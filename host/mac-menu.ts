import type { MenuItemConstructorOptions } from 'electron'

// macOS only exposes copy, paste, undo and standard window commands through the
// application menu. Without one, Command-C / Command-V do nothing in Electron.
export function macMenuTemplate(checkUpdates: () => void = () => {}): MenuItemConstructorOptions[] {
  return [
    {
      label: 'linku',
      submenu: [
        { role: 'about', label: '关于 linku' },
        { label: '检查更新…', click: checkUpdates },
        { type: 'separator' },
        { role: 'hide', label: '隐藏 linku' },
        { role: 'hideOthers', label: '隐藏其他' },
        { role: 'unhide', label: '全部显示' },
        { type: 'separator' },
        { role: 'quit', label: '退出 linku' },
      ],
    },
    {
      label: '文件',
      submenu: [{ role: 'close', label: '关闭窗口' }],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '拷贝' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '窗口',
      submenu: [
        { role: 'minimize', label: '最小化' },
        { role: 'zoom', label: '缩放' },
        { role: 'togglefullscreen', label: '切换全屏' },
        { type: 'separator' },
        { role: 'front', label: '前置全部窗口' },
      ],
    },
  ]
}
