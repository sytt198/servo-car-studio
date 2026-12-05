# 舵机小车工作台

[在线打开舵机小车工作台](https://sytt198.github.io/servo-car-studio/)。在本机先执行 `npm ci` 和 `npm run build`，再运行 `npm start` 或在 Windows 双击「打开舵机小车网页.cmd」。

## 结构与拼搭

- 「结构参数」调整整车外廓长度 101–141 mm、宽度 104.75–136.75 mm、轮胎外径 32–36 mm、轮胎颜色及上盖检修高度。前后右轮胎的纹理分别镜像到左轮。车顶原有 8 mm 凸点间距和两侧轮毂、PCB 保留原尺寸。
- 打开「随车身扩展凸点」后，拉长或加宽车身会在上盖新增空间按 8 mm 间距增加凸点。新增凸点可用于自由拼搭，并随 GLB 和 STL 导出。车身颜色独立于轮胎颜色，可用预设或自选色。
- 同一个三维视图中的「自由拼搭」提供 8 种组件。可以拖到车顶，或先选组件再点击三维视图或凸点定位板。支持改色、90° 旋转、移动、叠放和删除。`R` 旋转，`Esc` 取消，`Delete` 删除选中的组件。
- 「加装 Mosaico」打开按 60 × 60 × 18 mm 参考包络搭建的立式模块。模块与原车凸点对齐，占用定位板第 8–10 列。移开相冲突的组件后可安装。
- 参数与拼搭结果用于三维设计预览。伸长后的零件公差和 Mosaico 托架实物配合仍需实测。

## 运动与代码

- 「组装接线」包含 MOSAICO V4 的 12 月 5 日原理图截图和接线预设，按左轮 J7/GPIO19、右轮 J8/GPIO20 接线。「编译烧录」通过本机 ESP-IDF 编译动作代码，与 USB 实车控制衔接。[现场烧录工作台说明](docs/FLASH_WORKSHOP.md)

- 「Vibe Coding」将动作描述变成可校验的动作草案，也可直接编辑 `drive / wait / stop`。「动作预览」为每一步生成基于原车三维模型的动作图，显示左右轮命令，并与播放时间同步。
- 「控制源码」保留 Arduino 草图和 USB 串口控制，烧录前按板型确认 GPIO 和舵机中位。
- 「C6 热点遥控」沿用已有 ESP-IDF 热点控制页，模拟方向、速度、急停和校准。可在线编辑 HTML/CSS 并预览页面。修改的 JavaScript 随源码下载，由重新编译的固件运行。点击「下载 ESP-IDF 工程」保存含修改页的工程。
- 实车使用 XIAO ESP32-C6 的 `MakerCar-C6` 热点。下载的 ESP-IDF 工程支持在本机设置热点密码。D8/GPIO19 预设左轮，D9/GPIO20 预设右轮。[实车控制页](http://192.168.4.1/) · [固件说明](firmware/esp32c6-sg90-web/README.md)

## 项目和 Fusion

- 「保存项目」下载 JSON，包含尺寸、颜色、拼搭、Mosaico、动作、板卡和 C6 控制页。之后可在「项目导出」导入 JSON。
- GLB 保留当前外观。STL 是以毫米输出的装配网格。在 Fusion 中执行「插入网格」并选择毫米。[Autodesk 插入网格说明](https://help.autodesk.com/cloudhelp/ENU/Fusion-Mesh/files/MESH-INSERT-MESH.htm)
- `public/model` 提供从原 Fusion 装配生成的 GLB 和清单，包含 332 个原始零件组。

## 开发与校验

使用 Node.js 22。执行 `npm ci` 安装锁定版本，`npm run dev` 启动开发服务，`npm test` 和 `npm run check:model` 验证后用 `npm run build` 更新 `dist`。推送到 `main` 后 GitHub Actions 会构建并更新静态网页。

运动代码交互参考 [FoldBot](https://sophimotion.github.io/AE/#foldbot) 与 [Sophicore Wave](https://sophimotion.github.io/AE/?project=public-sophicore-wave)。
