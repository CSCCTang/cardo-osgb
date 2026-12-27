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

  // ---- slash 命令：/pkgname 打开面板（照 tcsensen）----
  ctx.effect(() => ctx.commands.register({
    name: 'cardo-osgb',
    description: '打开 低空解析 前端面板（只监听 127.0.0.1，链接 15 分钟内有效）',
    handler: async () => {
      const panel = globalThis[PANEL]
      if (panel === undefined) {
        return { kind: 'error', text: '低空解析 面板未启动（可能是端口占用）。插件本身可用，请用 skill 直接跑流水线。' }
      }
      const link = panel.issue()
      return {
        kind: 'success',
        text: [
          '低空解析 面板已生成（15 分钟内有效）：',
          '',
          `[打开 低空解析 面板](${link})`,
          '',
          '令牌只用于本次面板会话，不会被记录或转发。',
        ].join('\n'),
      }
    },
  }), 'cardo-osgb: command')

}
