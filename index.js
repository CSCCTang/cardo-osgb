// cardo-osgb 的 Host 半：把包内 skill 注册到 ctx.skills。
// 依据《dsh 插件开发标准（现行版）》5.1、6.1。
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { PanelServer } from './panel/server.js'

export const name = 'cardo-osgb'
export const inject = ['skills', 'commands']

const skillDir = join(dirname(fileURLToPath(import.meta.url)), 'skills', 'cardo-osgb')

function skillBody(raw) {
  // 去掉 YAML frontmatter：模型侧只接正文
  return raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
}

/** 面板服务在 profile 里只有一个实例 */
const PANEL = Symbol.for('cardo-osgb.panel')

export function apply(ctx) {
  // 浏览引擎随包分发：缺了说明安装不完整，提示重装，不中断插件加载。
  if (!existsSync(join(skillDir, 'assets', 'viewer', 'tool', 'caddy.exe'))) {
    console.warn(
      '[cardo-osgb] 包内缺模型浏览引擎 assets/viewer（安装包不完整）：07 将跳过「模型浏览」。\n' +
      '  期望 skills/cardo-osgb/assets/viewer/tool/caddy.exe；请重新安装本插件。'
    )
  }
  ctx.skills.register({
    name: 'cardo-osgb',
    description: "Cardo 低空解析流水线：OSGB 转 3D Tiles、模型体检与现状指标。",
    whenToUse: "用户要把 OSGB 倾斜模型包转成 3D Tiles、做模型体检与现状指标，产出《模型体检报告》《现状指标》《指标说明》时使用。",
    source: 'custom',
    content: skillBody(readFileSync(join(skillDir, 'SKILL.md'), 'utf8')),
    resourceBase: { kind: 'directory', path: skillDir },
  })
  // ---- 前端面板（只监听 127.0.0.1；起不来不影响 skill，只是没有入口）----
  ctx.effect(async () => {
    const panel = new PanelServer({ pkgName: 'cardo-osgb', label: 'Cardo 低空解析' })
    try {
      await panel.start()
      globalThis[PANEL] = panel
      ctx.logger?.info?.('[cardo-osgb] 面板已启动：' + panel.origin())
    } catch (error) {
      ctx.logger?.warn?.('[cardo-osgb] 面板未能启动：' + (error?.message ?? error))
    }
    return async () => {
      if (globalThis[PANEL] === panel) globalThis[PANEL] = undefined
      await panel.stop()
    }
  }, 'cardo-osgb: panel')

  // ---- slash 命令（2026-12-27 纠正分工）----
  //   /cardo-osgb       → 跑流水线，不带前端、不弹卡片
  //   /cardo-osgb-panel → 打开前端面板，弹卡片带令牌链接
  // 股东原话：「/cardo-invest 不应该是不带前端的么?怎么是带卡片的呀」
  ctx.effect(() => ctx.commands.register({
    name: 'cardo-osgb',
    description: '低空解析流水线：按工作区跑 开工.py，产出低空解析成果。不带前端。',
    input: { hint: '工作区目录（可留空）', attachments: false },
    handler: async (invocation) => {
      const ws = String(invocation?.rawInput ?? '').trim()
      if (!ws) {
        return {
          kind: 'error',
          text: [
            '请带上工作区目录。例如：',
            '',
            '```',
            '/cardo-osgb D:\\TCEnterprise\\CSCCCardo\\work\\某项目',
            '```',
            '',
            '不带路径就跑，会把不该动的地方当成工作区（会新建 6 个目录、2 个文件）。',
            '想用图形界面，请用 `/cardo-osgb-panel`。',
          ].join('\n'),
        }
      }
      // 直接 spawn 开工.py —— 不弹卡片、不走前端
      const { existsSync, statSync } = await import('node:fs')
      const { spawn } = await import('node:child_process')
      const { join, resolve } = await import('node:path')
      const abs = resolve(ws)
      if (!existsSync(abs)) {
        return { kind: 'error', text: `工作区不存在：${abs}` }
      }
      if (!statSync(abs).isDirectory()) {
        return { kind: 'error', text: `工作区必须是目录：${abs}` }
      }
      const script = join(skillDir, '开工.py')
      if (!existsSync(script)) {
        return { kind: 'error', text: `找不到 ${script}` }
      }
      const out = await new Promise((done) => {
        const child = spawn('python', [script, '--workspace', abs, '--no-install'], {
          cwd: abs,
          env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' },
          windowsHide: true,
        })
        let buf = ''
        child.stdout.setEncoding('utf8')
        child.stderr.setEncoding('utf8')
        child.stdout.on('data', (c) => { buf += c })
        child.stderr.on('data', (c) => { buf += c })
        child.on('error', (e) => done({ code: -1, buf: String(e?.message ?? e) }))
        child.on('close', (code) => done({ code, buf }))
      })
        // 只回最后 30 行，别把整屏日志倒进对话
        const tail = out.buf.trim().split(/\r?\n/).slice(-30).join('\n')
        const lines = out.buf.trim().split(/\r?\n/)

        // 2026-12-27 股东：「跑流水线，**并告诉用户接下来怎么做**」
        // 按退出码分三支，每种都给具体动作，不写空话
        let head, next
        if (out.code === 0) {
          head = '低空解析流水线跑完了。'
          next = [
            '## 接下来',
            '',
            `1. **看成果**：\`${abs}\\成果文件\` 里的《低空解析成果》`,
            '2. **自审**：先用 3D 浏览看一下模型是否完整，再取 2.5D 指标做台账。',
            '3. **要改就续跑**：改完输入或参数后，`/cardo-osgb ' + abs + '` 会从头覆盖；只改后面几步就用面板的「从第几步开始」',
            '',
            '想用图形界面：`/cardo-osgb-panel`',
          ].join('\n')
        } else if (out.code === 3) {
          // 退出码 3 = 缺料，这是正常业务状态，不是故障
          head = '低空解析停在缺料这一步了（不是故障）。'
          // 只抓真正标 ✗ 的行（「放料清单」「可选件」这些不是缺料）
          const missing = lines.filter((l) => /^\s*✗/.test(l)).slice(-6)
          next = [
            '## 接下来',
            '',
            '1. **补齐材料**：把缺的文件放进 `' + abs + '\\输入文件\\`',
            missing.length
              ? '2. **这次缺的是**：\n' + missing.map((l) => '   - `' + l.trim() + '`').join('\n')
              : '2. **缺什么**：看上面输出里带 ✗ 的行',
            '3. **补完续跑**：`/cardo-osgb ' + abs + '`（会从断点接着跑）',
            '',
            '用面板看「上次停在几步」更方便：`/cardo-osgb-panel`',
          ].join('\n')
        } else {
          head = `低空解析流水线退出码 ${out.code}，中途挂了。`
          // 只抓真正的失败行，不要 INFO 级的「通过」「FAIL 0」
          const bad = lines.filter((l) =>
            /^\s*✗/.test(l) || /第 \d+ 步失败/.test(l) || /^\[失败\]/.test(l.trim())
            || /Traceback \(most recent call last\)/.test(l)).slice(-6)
          next = [
            '## 接下来',
            '',
            bad.length
              ? '1. **失败原因**：\n' + bad.map((l) => '   - `' + l.trim() + '`').join('\n')
              : '1. **失败原因**：看上面输出里带 ✗ 或 Error 的行',
            `2. **看完整日志**：\`${abs}\\过程文件\\00-总控\\运行日志.json\``,
            '3. **修好后续跑**：`/cardo-osgb ' + abs + '`',
            '',
            '拿不准就把上面这段贴给助手，让它接着排。',
          ].join('\n')
        }
        return {
          kind: out.code === 0 ? 'success' : 'error',
          text: [
            head,
            '',
            '```',
            tail,
            '```',
            '',
            next,
          ].join('\n'),
        }
      },
  }), 'cardo-osgb: command')

  ctx.effect(() => ctx.commands.register({
    name: 'cardo-osgb-panel',
    description: '打开低空解析前端面板（只监听 127.0.0.1，链接 15 分钟内有效）',
    handler: async () => {
      const panel = globalThis[PANEL]
      if (panel === undefined) {
        return {
          kind: 'error',
          text: '低空解析 面板未启动（多半是端口被占）。请重启 DSH；'
            + '急用可直接用 `/cardo-osgb` 走命令行流水线。',
        }
      }
      const link = panel.issue()
      return {
        kind: 'success',
        text: [
          '低空解析 面板已生成（15 分钟内有效）：',
          '',
          '[打开 低空解析 面板](' + link + ')',
          '',
          '令牌只用于本次面板会话，不会被记录或转发。',
        ].join('\n'),
      }
    },
  }), 'cardo-osgb-panel: command')

}
