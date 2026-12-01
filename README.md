# Today 1.2.0 三栏补丁

适用于 1102house Today 1.2.0 的 Windows x64 版。这是非官方补丁。[Today 官方页面](https://1102houseclub.com/products/today-mini-to-do-list)

- Today、Tomorrow 和 Future 可等高并排。Future 可按日期安排待办，到期后自动进入相应清单。
- 未完成的任务会跨日保留。点击 Today 顶部日期可查看只读历史。
- 界面保留原版英文标题，任务文字使用「字制区喜脉喜欢体」。

## 下载与安装

1. 从 [GitHub Releases](../../releases) 下载补丁，将 `apply-patch.cjs` 和补丁 JSON 放在同一目录。
2. 准备你从 1102house 取得的 Windows x64 安装版或便携版中的原版 `resources/app.asar`，以及「字制区喜脉喜欢体」（FontQu Smile）的 `.ttf` 文件。补丁下载仅包含脚本和补丁数据。[字体作者发布页](https://mp.weixin.qq.com/s/I8EcwaG2OymVHtqWNe6rWg) · [授权下载渠道](https://www.maoken.com/freefonts/22002.html)
3. 从 Windows 托盘菜单退出 Today。先把原版 `app.asar` 复制到另一个位置备份。
4. 在补丁目录打开 PowerShell，用 [Node.js](https://nodejs.org/) 运行以下命令。将示例路径换成你的实际路径。

   ```powershell
   node .\apply-patch.cjs 'C:\Today\resources\app.asar' 'C:\Fonts\FontQu-Smile.ttf' '.\app.patched.asar'
   ```

5. 将生成的 `app.patched.asar` 复制到 Today 的 `resources` 目录，改名为 `app.asar` 并替换原文件，然后重新打开 Today。要还原原版，退出 Today 后将备份复制回原位置。

## 历史记录

补丁从启用后开始保存每日记录。旧版中仍保留且带有完成日期的任务可补入历史。安装补丁前已删除或清空的旧记录无法补回。
