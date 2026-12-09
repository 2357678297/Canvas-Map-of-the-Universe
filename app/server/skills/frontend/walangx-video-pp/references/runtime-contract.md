# WalAngX 视频分析运行契约

该 Skill 的 Markdown 只定义事实边界和输出结构，不包含、加载或执行任意脚本。运行时固定由服务端 `video-analysis-v1` 白名单执行器提供。

## 输入

- 只接受当前登录用户拥有的一个持久视频资产 `assetId`。
- 不接受任意 URL、文件系统路径、客户端 evidence JSON 或 Skill 包内代码。
- 片段最长 15 秒，服务端探测时长为最终依据，允许最多 0.5 秒媒体容器误差。
- 元数据必须保留 `originalDuration`、`sourceStart`、`sourceEnd` 和 `analyzedDuration`。

## 任务

状态依次为：`queued`、`probing`、`extracting`、`transcribing`、`reading_text`、`understanding`、`merging`、`composing`，最终进入 `completed`、`failed` 或 `cancelled`。

每个任务绑定 `userId`、`assetId`、`requestId` 和 source hash。相同幂等键不得重复分析或重复结算。取消和失败必须停止后续阶段；刷新后客户端通过任务 ID 恢复。

## 证据

完成态必须同时引用服务端保存的 evidence pack v1 和 report pack v1。聊天请求只能携带 `jobId`、`evidencePackId`、`schemaVersion`、`reportPackId` 和 `reportSchemaVersion`，不得携带可替换的证据或报告正文。缺少 `reportPackId` 的任务不能进入 `completed`。

证据至少声明：

- 实际分析片段范围和服务端探测时长。
- 画面事实、镜头时间线、OCR、转录和声音维度的读取状态。
- 每个事实的时间码或稳定证据 ID。
- 未读取、低置信或冲突证据的 quality warning。

浪浪和画布 AI 描述必须读取同一个 evidence pack 和 report pack。任何维度缺失时如实降级，不得把故事板推断写成已听到音频，也不得声称分析了未上传的原视频部分。

## 报告与画布投影

- report pack 必须完整通过 10 部分报告 Schema、时间线闭合和 shot ID 一一对应校验。
- 浪浪首次分析直接展示按镜头排列的结构化脚本文本，不把完整 Markdown 报告或模型参数 JSON 作为用户主结果。
- 画布只创建一张普通提示词节点，按镜头顺序写入完整结构化脚本文本；不得创建独立报告卡或逐镜头提示词卡。
- 源视频到脚本提示词节点保留标准 `reference_video` 连线，不新增报告专用连线角色。
- 未确认生成模型时脚本提示词节点保持待选模型；投影保持当前视角，不调用全局适配画布。
