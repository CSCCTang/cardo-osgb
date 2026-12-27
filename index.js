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
      const ok = out.code === 0
      return {
        kind: ok ? 'success' : 'error',
        text: [
          ok
            ? '低空解析流水线跑完（不走前端）。'
            : `低空解析流水线退出码 ${out.code}（3 = 缺料，补料后重跑即可）。`,
          '',
          '```',
          tail,
          '```',
          '',
          `成果在 \`${abs}\\成果文件\`。想用图形界面：\`/cardo-osgb-panel\``,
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
