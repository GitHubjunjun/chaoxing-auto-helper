# 学习通自动学习助手（纯做题版）

学习通作业 / 章节测验的**手动答案填涂脚本**。只做一件事：把答案按题号填进当前页，逐题回读核对并反馈一致率，由用户自己提交。

- **无答题 API、无搜题接口、无视频刷课、无自动提交**
- 支持作业页、章节测验（含三层嵌套 iframe）、手机端测验
- 点「开始作答」才执行；不自动运行、不跨标签自动触发
- 严格 `<<<题号>>>` 块格式，简答题多行长文本不截断
- 离线内嵌反爬字体解密（Typr + 20906 条字形表），提取题目无乱码
- 「📋 提取题目」复制题目/选项；「📥 导出MD」导出含内联图片的 Markdown，自动按试卷标题命名

## 安装

脚本猫或篡改猴，安装 `userscript/chaoxing-auto-helper.user.js`（或 GitHub Release 附件）。首次安装后，后续「检查更新」会从 GitHub raw 拉取 `userscript/chaoxing-auto-helper.meta.js`。

> 若从很旧版本升级，首次请手动粘贴一次新脚本以写入 `@updateURL`。升级后**刷新已打开的作业标签页**才会加载新代码。

## 使用

1. 打开作业 / 章节测验页，右下角出现「学习通做题助手」面板
2. 把答案整份贴进答案框（格式见 [答案标准格式.md](答案标准格式.md)）
3. 「覆盖答案」开关：开（默认）= 覆盖已答题重新填；关 = 跳过已有答案
4. 点「▶ 开始作答」→ 状态行显示 `✅ 已填写 N/N 题 · 核对一致率 X% · 未自动提交 · v2.1.8`
5. 自己检查后点页面的「提交」

辅助按钮：
- **📋 提取题目**：提取当前页（含嵌套 iframe）题目与选项到文本框，可直接复制给其他 AI 出题
- **📥 导出MD**：生成 Markdown 文件，选项/题干中的图片就地内联为 data URL，文件名自动取试卷标题，保存时可选桌面

## 答案格式

只接受严格块格式（或严格 JSON），块内任意多行原文照收：

```
<<<1>>>
C
<<<13>>>
BCD
<<<24>>>
对
<<<16>>>
SMC曲线呈U形，随产量增加先下降后上升，
并分别穿过AVC曲线和AC曲线的最低点。
```

完整规范见 [答案标准格式.md](答案标准格式.md)。

## 开发

```bash
node build/build-userscript.cjs          # 构建单文件产物 + meta.js
node build/build-userscript.cjs --check  # 仅校验
node tests/test-build.cjs                # 产物静态校验（45 项）
node tests/test-quiz-only.cjs            # 离线功能回归（11 项）
```

结构：

| 路径 | 说明 |
|---|---|
| `extension/src/quiz-only.js` | 主逻辑（唯一源文件） |
| `extension/src/vendor/TyprMd5.js` | 内嵌字体解析 + md5 |
| `extension/src/vendor/Table.json` | 内嵌字形哈希对照表 |
| `build/build-userscript.cjs` | 拼接、校验、输出 `.user.js` 与 `.meta.js` |
| `userscript/` | 构建产物 |
| `tests/` | 离线测试 |

`@namespace` 与 `@updateURL` / `@downloadURL` 均指向 `GitHubjunjun/chaoxing-auto-helper`。

## 第三方组件

- `extension/src/vendor/TyprMd5.js`：内嵌 [Typr.js](https://github.com/photopea/Typr.js)（MIT）与 [blueimp-md5](https://github.com/blueimp/JavaScript-MD5)（MIT），用于离线解析页面字体
- `extension/src/vendor/Table.json`：字形轮廓哈希与字符的映射数据

本项目不含答题 API 调用；除导出 Markdown 时读取同源图片、以及从 GitHub raw 检查版本更新外，不发起外部网络请求。

## 免责声明

这是一个面向个人学习与技术验证的浏览器脚本，用于研究用户脚本注入、页面结构解析、字体混淆与表单填涂等前端技术。

脚本不联网搜题、不调用任何模型或答题接口，也不替你点击「提交」；答案由使用者自行准备并核对，提交与否、提交结果均由使用者自行负责。

请遵守所在学校的教学纪律与学术诚信要求。因使用本脚本引发的成绩、账号或纪律相关后果由使用者自行承担，项目作者不承担任何责任。

脚本仅在本地浏览器内运行，不采集账号信息，也不向第三方上传题目或答案内容。

## License

[MIT](LICENSE)
