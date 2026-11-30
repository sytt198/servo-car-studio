# ESP32-C6 热点遥控

面向 XIAO ESP32-C6 和两只 SG90 360° 连续旋转舵机。左轮信号 D8/GPIO19，右轮信号 D9/GPIO20。舵机使用合适的 5V 电源，信号参考地和 C6 共地。首次校准时将车轮架空。

在 ESP-IDF 6.1 环境中执行：

```sh
idf.py set-target esp32c6
idf.py menuconfig
idf.py build
idf.py -p YOUR_PORT flash
```

在 `menuconfig` 的 **Maker Car hotspot** 中设置 8–63 字节的 WPA2 密码。设置只保存在本地 `sdkconfig`；固件以上电停车状态启动，密码缺失或无效时热点关闭。

连接 `MakerCar-C6` 后在浏览器打开 [实车控制页](http://192.168.4.1/)。启用控制后按住方向键行驶，松手停车。「停止」解除控制。运动时 600 ms 无有效驱动指令会停车。

在「舵机校准」分别设置左右轮停止脉宽、方向和最大偏移。设置保存到 NVS。要迭代网页可更改 `main/index.html`，再重新编译和烧录。
