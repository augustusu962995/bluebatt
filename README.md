# BlueBatt 蓝牙电量监控 v1.1

Windows 桌面端无线外设电量监控工具，功能对标 [EasyBluetooth](https://easybluetooth.net/) 的
**免费版 + 会员版 + 2.4G 扩展包**（本版本全部解锁，无付费墙）。

支持两类数据源：

- **蓝牙**：耳机 / 鼠标 / 键盘 / 手柄（走 Windows 蓝牙协议栈）
- **2.4G**：罗技 LIGHTSPEED / Unifying / Bolt 接收器下的设备（走 HID++ 协议，已实机验证 G304）

UI 采用 Windows 11 Fluent 设计语言，提供经典 / 赛博朋克 / 梦幻极光三套主题。

---

## 一、功能一览

### 基础能力

| 能力 | 状态 | 说明 |
|---|---|---|
| 实时电量监控 | ✅ | 蓝牙 5 秒一轮，2.4G 20 秒一轮 |
| 托盘图标电量显示 | ✅ | 电池 / 数字 / 环形 三种风格，随电量变色 |
| 低电量提醒 | ✅ | 分级阈值（默认 30/20/10），应用内 Toast 或系统通知 |
| 主题皮肤 | ✅ | 经典 / 赛博朋克 / 梦幻极光 |
| 开机自启动 | ✅ | 写入 HKCU Run，可静默进托盘 |
| 历史电量统计 | ✅ | 1 小时 / 24 小时 / 7 天 / 30 天 / 自定义范围，保留 90 天 |
| 自定义语音包 | ✅ | 系统 TTS + 自定义音频包，支持按设备配置与多语音轮播 |

### 会员版能力

| 能力 | 状态 | 说明 |
|---|---|---|
| 桌面 Widget 悬浮窗 | ✅ | 置顶常驻、可拖动、位置记忆、透明度可调、可选鼠标穿透 |
| 高级主题皮肤 | ✅ | 赛博朋克（霓虹）/ 梦幻极光（渐变） |
| 数据接口导出全部设备 | ✅ | `apiExportAll` 默认开启 |
| 外部显示全部设备 | ✅ | AIDA64 最多写 10 台，OSD 最多 8 行 |
| 自定义托盘风格与设备图标 | ✅ | 3 种托盘图标 + 2 套设备图标（线性 / 彩色实心） |
| 多设备独立语音 | ✅ | 每台设备可单独指定语音包或关闭提醒 |
| 多段阈值分级提醒 | ✅ | 自定义任意阈值列表，逐级提醒 |
| 多语音轮播 | ✅ | 同一语音包内多条音频依次播放 |
| 高级电量统计 | ✅ | 30 天跨度 + 自定义时间范围 |
| 电量续航预测 | ✅ | 按最近 6 小时放电速率估算剩余时间与耗尽时刻 |
| 优先技术支持 | ✅ | 一键生成/复制诊断信息 |

### 2.4G 扩展包

| 能力 | 状态 | 说明 |
|---|---|---|
| 罗技 2.4G 设备识别 | ✅ | HID++ 2.0 / 4.x，实机验证 G304（电量 90%） |
| 同接收器多设备 | ✅ | 支持一个接收器下的 1~6 号槽位设备 |

---

## 二、运行

免安装：双击 `BlueBatt.exe`（整个文件夹一起移动，不能只拷 exe）。

数据目录：`%APPDATA%\BlueBatt\`

```
settings.json      设置
history.json       历史电量（保留 90 天，自动降采样）
public\latest.json 文件桥（实时导出）
public\latest.txt  文件桥（纯文本）
voicepacks\        自定义语音包目录
```

---

## 三、电量数据从哪来

### 蓝牙

Windows 在设备上报电量时写入 PnP 属性：

- `DEVPKEY_Bluetooth_Battery` = `{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2`

枚举两类节点：`Class=Bluetooth & BTHLE\*`（低功耗）与 `Class=System & BTHENUM\*`（经典）。
同一只耳机通常有 3 个节点，按 `ContainerId` 归并成 1 台，电量取众数。

### 2.4G（HID++）

罗技接收器把已配对设备挂在 1~6 号槽位上，通过厂商 HID 集合（usagePage `0xFF00`）通信：

1. `IRoot(0x0000).ping()` 判断槽位是否有设备
2. `IRoot.getFeature(0x1000)` 拿到电量特性索引
3. `0x1000.getBatteryLevelStatus()` 返回电量 / 充电状态
4. `0x0005 DEVICE_NAME` 读设备名

实现见 `lib/hidpp.js`。一个接收器可同时读多台设备，因此不存在「同分组多设备受限」。

**限制**：无线设备静止一段时间后会进入省电休眠，此时连接收器都不回包。
程序会保留最后一次读数（5 分钟）并显示「设备休眠中」，移动鼠标后自动恢复。

---

## 四、统一标准数据接口

设置中开启后监听 `127.0.0.1:8760`（仅本机）。

| 端点 | 说明 |
|---|---|
| `GET /` | 可视化面板（3 秒刷新） |
| `GET /api/v1/status` | 完整状态（含集成状态） |
| `GET /api/v1/devices` | 全部设备 |
| `GET /api/v1/device` | 第 1 台可见设备 |
| `GET /health` | 存活检查 |

```json
{
  "apiVersion": "1.0",
  "app": "BlueBatt",
  "appVersion": "1.1.0",
  "timestamp": 1794413199470,
  "count": 2,
  "visibleCount": 2,
  "devices": [
    {
      "index": 1,
      "id": "24g:3a433533463a3032:1",
      "name": "G304 Lightspeed Wireless Gaming Mouse",
      "type": "mouse",
      "typeName": "鼠标",
      "battery": 90,
      "charging": false,
      "connected": true,
      "level": "good",
      "mac": "",
      "lastSeen": 1794412670694
    }
  ],
  "visible": [],
  "primary": {},
  "integrations": {}
}
```

`type`：`headset` / `mouse` / `keyboard` / `gamepad` / `hid` / `other`
`level`：`good` / `mid` / `low`

---

## 五、外部显示

### AIDA64

开启后每次电量变化写入：

```
HKCU\Software\FinalWire\AIDA64\ImportValues
  Str1..Str10 = "设备名 90%"
  DW1..DW10   = 90
```

AIDA64 → 设置 → 外部应用程序 → 勾选「允许导入外部值」，在 SensorPanel 插入对应 Str/DW。

### RTSS 游戏内 OSD（Beta）

通过 `RTSSSharedMemoryV2` 共享内存写入多行文本（借 koffi 调 Win32 API）。
需要在设置中开启，并保持 RTSS 运行；「检测」按钮会显示连接状态与 RTSS 版本。

> 说明：本功能的共享内存布局按 RTSS SDK 实现，开发机未安装 RTSS，
> 因此**只做了模块加载与失败降级验证，未做真实 RTSS 游戏内验证**。
> 若你的 RTSS 中不显示，请用「生成诊断信息」把状态发出来，我按实际版本调整偏移。
> 稳定的替代方案是「游戏内 OSD 悬浮窗」，不受 RTSS 版本影响。

### 文件桥

任何脚本可读：`%APPDATA%\BlueBatt\public\latest.json` / `latest.txt`

---

## 六、已知限制

1. **2.4G 只做了罗技 HID++ 协议**。雷蛇 / VGN / ATK / 迈从等走各自私有协议，
   需要单独逆向适配，本版本未包含（未做就是未做，不做假识别）。
2. **Xbox Game Bar 小组件未内置**。Game Bar 组件必须是 UWP/MSIX 包并有商店签名，
   本版本用 OSD 悬浮窗覆盖同一场景。
3. RTSS 输出为 Beta，见上。
4. 4. 设备必须支持电量上报；部分老设备或厂商私有协议不暴露电量。

---

## 七、开发与打包

```bash
npm install
npm start           # 开发运行
npm run dev         # 演示模式
```

打包（本项目使用 asar 直出，绕开 electron-builder 在本机的目录清理限制）：

```bash
# 1. 暂存应用文件（含原生依赖）
#    node-hid / koffi / @koromix/koffi-win32-x64 / pkg-prebuilds
# 2. 打包 asar，node_modules 解包到 app.asar.unpacked
node node_modules/@electron/asar/bin/asar.js pack .stage/app .stage/app.asar --unpack-dir node_modules
# 3. 覆盖到 win-unpacked/resources/
```

原生模块必须放在 `resources/app.asar.unpacked/node_modules/` 下，
否则 asar 内无法加载 `.node` 文件。

目录：

```
main.js              主进程：窗口 / 托盘 / 提醒 / 调度 / 集成
lib/scanner.js       蓝牙电量采集（常驻 PowerShell 流式读取 + 节点归并）
lib/hidpp.js         2.4G HID++ 电量采集（node-hid）
lib/history.js       历史存储、降采样、查询、演示数据
lib/api.js           统一标准数据接口
lib/rtss.js          RTSS 共享内存输出（koffi）
lib/toast.js         仿系统 Toast 通知窗
lib/voice.js         语音提醒（TTS + 语音包 + 轮播）
lib/tray-icon.js     托盘图标离屏渲染（3 种风格）
lib/integrations.js  AIDA64 / 文件桥
src/                 主界面、Widget、OSD、托盘渲染页
tools/               图标生成、截图自检、HID++ 调试脚本
```
