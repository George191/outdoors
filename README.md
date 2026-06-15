# 向野

移动端优先的户外轨迹 MVP。当前实现为零依赖 PWA 原型，用来快速验证界面、轨迹、天气预警、离线缓存和组队位置体验。

## 运行

```powershell
npm.cmd start
```

打开：

```text
http://127.0.0.1:4173
```

如果 PowerShell 禁止 `npm` 脚本，可直接运行：

```powershell
node server.js
```

## 已实现

- Strava 风格的移动端主界面和底部导航
- 活动首页、路线地图、运动记录、组队、我的五个主视图
- GPX 轨迹导入、距离/爬升/海拔统计
- Canvas 地图渲染、轨迹线、当前位置、天气风险点
- 离线地图缓存状态模拟和 PWA service worker
- 通过 `openepi-client` 获取地点经纬度和路线分段天气
- 轨迹分段天气计算，支持提前 X 小时预警
- 地图动态天气层：小雨、中雨、大雨、雷阵雨、下雪、大风、大雾
- 高程与坡度查看：高程剖面、最陡坡度、坡降、坡度分段
- 队伍邀请码、队员位置、在线状态和电量展示
- 低耗电记录模式模拟、运动计时、速度、配速、GPX 导出

## 离线地形

离线地图需要拆成两类数据：

- 地图瓦片：负责底图、道路、水系、等高线等显示。
- 高程数据：负责海拔、坡度、爬升、地形拉高，可来自 DEM/terrain tiles。

当前 MVP 使用 GPX/示例轨迹自带高程计算坡度。接入真实离线地形时，可缓存路线走廊范围内的 DEM 瓦片，再用同一套高程面板和坡度计算渲染真实地形数据。

## 下一步

- 接入真实地图 SDK：MapLibre Native 或 Mapbox
- 接入真实天气 API：按轨迹采样点和预计到达时间查询
- 接入离线 DEM：路线走廊缓存、坡度重算、3D 地形拉高
- 接入原生定位引擎：Android Fused Location Provider、iOS Core Location
- 接入后端队伍位置同步：WebSocket 或低频轮询
- 用 Capacitor/React Native/Flutter 包装 Android 和 iOS
