# 哈尔的移动城堡 · 阿尔卑斯草甸行走（Three.js 实时 3D 场景）

用纯网页（Three.js + 自写后期 + Web Audio）还原一段"移动城堡在雪峰下的高山草甸上行走"的 10 秒分镜并延展为 44 秒长走：
粉紫晨雾散开成湛蓝晴空，镜头左摇推近后跟随，城堡迈着四条等长活塞腿走过草甸、烟囱冒着浓烟、顶部旗帜迎风飘动；
远处是雪山、迷雾与蓝调针叶林，近处是木屋、羊群、山腰小屋、野花与虚化前景。

> **在线体验**：直接打开本仓库主页 **About** 中的 Demo 链接（GitHub Pages 静态页，打开即看实时 3D 场景；微信内首次触摸/点击后原版配乐解锁播放）。

## 线上实测

| 桌面浏览器（1280×720） | 手机竖屏（自动切轻量档） |
| --- | --- |
| ![online desktop](docs/online_screenshot.jpg) | ![online mobile](docs/online_mobile.jpg) |

![cover](docs/cover.jpg)

## 画面截图

| 晨雾（0.6 s） | 晴空（9.6 s） |
| --- | --- |
| ![pastel](docs/final_t00_pastel_mist.jpg) | ![clear](docs/final_t09.6_clear_sky.jpg) |

| 长走第 34 秒 | 拖动环视 |
| --- | --- |
| ![long walk](docs/final_t34_long_walk.jpg) | ![orbit](docs/final_orbit_view.jpg) |

| 手机竖屏 | 朋友圈视频样张 |
| --- | --- |
| ![mobile](docs/mobile_portrait.jpg) | ![poster](docs/poster_moments.jpg) |

Blender Cycles 渲染静帧（用于对照城堡/材质效果）：

![blender still](docs/blender_render_03_walk.jpg)

## 交互

| 操作 | 效果 |
| --- | --- |
| 拖动 / 单指滑动 | 环视（水平 ±41°、俯仰 ±15°，阻尼缓动） |
| 滚轮 / 双指捏合 | 推近拉远（0.62×–1.6×） |
| 双击画面 | 视角复位 |
| `空格` | 暂停 / 继续 |
| `R` | 回到 0 秒并复位视角 |
| `←` / `→` | 暂停并微调时间 ±0.5 秒 |
| `M` / 右上角音乐胶囊 | 背景音乐开 / 关 |

页面无标题、无水印，仅有右上角半透明音乐胶囊与一条数秒后淡出的操作提示。
配乐默认开启：在禁止自动播放的浏览器/微信中，首次任意触摸、点击或按键即可解锁播放（等待态首次点胶囊只开始播放，不会误关）。

## 画面与实现

- **城堡**：加载自建的 Blender 模型（约 22.5 万三角面静态网格 + 12 段腿部刚体）。把 Blender 程序化噪波色带材质（蓝钢穹顶、铜锅炉与铜绿、红陶瓦、青绿船壳、黄铜件、镀铬活塞杆等 60+ 材质）烘焙为顶点色，网页端用 PBR 材质 + 金属度/粗糙度/环境反射表还原；窗灯为 HDR 自发光；单层薄片（尾扇、旗帜、花叶）双面渲染。
- **行走**：四条腿为同一模板腿的镜像复用，解析两段 IK + 对角步态（周期 3.4 s、速度 0.70 m/s、步幅 0.71 m），高跷式对称站位。
- **旗帜**：顶部主旗、山墙小旗与烟囱间的信号旗在顶点着色器中随风摆动。
- **草甸**：Blender 环境草地噪波色带 + 多层细节与法线凹凸，整体去饱和成淡灰绿；上万簇随风摇曳的细草、约 1300 株野花、羊群、栅栏与木屋。
- **远景**：224×64 雪山高度场（岩石/积雪/雪沟/空气透视顶点色）、7 层程序化雾带、约 1300 棵实例化锯齿云杉、叶片图集卡片阔叶树、程序化积云与晨雾→晴空过渡。
- **后期**：HDR → 两级 Bloom → ACES → 时间轴调色（晨雾抬黑粉紫 / 晴天清透）→ FXAA → 轻微暗角与细颗粒 → 奶白循环淡入淡出。
- **分镜**：44 秒循环 = 10 秒推近分镜（晨雾转晴、镜头左摇推近）+ 34 秒跟随行走（全程约 30.8 m、约 52 次落脚），末尾 1.9 秒淡出回奶白。
- **配乐**：参考视频原音轨（切掉开头 4 秒音效片段，保留 4–105 s 并做响度归一，101 秒），Web Audio 解码后整曲无缝循环；版权归原作者所有。

## 本地运行

```bash
# 直接预览已构建的静态站点
python3 -m http.server 8080 --directory web
# 打开 http://127.0.0.1:8080/

# 从源码构建（需要 Node.js 18+）
npm install
npm run dev      # 开发服务器
npm run build    # 构建到 web/
```

## 目录结构

```text
web/                    构建好的静态站点（index.html + assets/：castle.glb、bgm.mp3、JS、CSS）
src/                    Three.js 场景源码（main / castle / terrain / flora / mountains / sky / village / post / audio / materials / utils）
docs/                   README 截图（JPG）
index.html              页面模板
vite.config.js          Vite 配置（base './'，输出到 web/）
.github/workflows/      GitHub Pages 自动部署（上传 web/）
```

## 说明

- 场景为纯前端实时渲染（WebGL2 / Web Audio），无后端、无外链 CDN 与外部贴图；移动端访问时自动切到轻量档。
- 参考素材（原视频、关键帧、Blender 工程与离线单文件版本、25 秒朋友圈横屏视频）不随仓库分发；视频与离线网页见本仓库的 **Releases**。
- 本项目仅作技术演示，相关 IP 与配乐版权归原作者所有。
