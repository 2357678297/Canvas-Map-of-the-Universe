import { outputSize } from './document.js'

export function targetCanvas(ratio, longEdge) {
  return Object.assign(document.createElement('canvas'), outputSize(ratio, longEdge))
}
export function photograph(runtime, data, frame, source) {
  const canvas = targetCanvas(data.aspectRatio, 1920)
  runtime.renderFrame(data, frame, canvas, source)
  return new Promise((resolve,reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(Error('当前帧读取失败，请重新拍摄。')), 'image/png'))
}
export async function exportMovie(runtime, data, options, signal, progress) {
  const { Output, Mp4OutputFormat, CanvasSource, BufferTarget, canEncodeVideo } = await import('mediabunny')
  const { source, simple, fps, longEdge } = options
  const canvas = targetCanvas(data.aspectRatio, longEdge)
  const bitrate = 8_000_000
  if (!await canEncodeVideo('avc', { width: canvas.width, height: canvas.height, bitrate })) {
    throw Error('当前设备没有可用的 H.264 编码器。请降低清晰度或检查显卡设置。')
  }
  const target = new BufferTarget(), output = new Output({ format: new Mp4OutputFormat({ fastStart:'in-memory' }), target })
  const video = new CanvasSource(canvas, { codec:'avc', bitrate, keyFrameInterval:2, sizeChangeBehavior:'deny' })
  const duration = data.timeline.durationFrames / data.timeline.fps
  const count = Math.ceil(duration*fps)
  output.addVideoTrack(video, { frameRate:fps })
  signal.throwIfAborted()
  await output.start()
  runtime.exporting(true)
  try {
    for (let i=0; i<count; i++) {
      signal.throwIfAborted()
      const t = i/fps
      runtime.renderFrame(data,t*data.timeline.fps,canvas,source,simple)
      await video.add(t,Math.min(1/fps,duration-t))
      progress(Math.round((i+1)/count*100))
      if (i%6 === 0) await new Promise(resolve => setTimeout(resolve,0))
    }
    signal.throwIfAborted()
    await output.finalize()
    if (!target.buffer?.byteLength) throw Error('导出文件为空，请重试。')
    return new Blob([target.buffer],{type:'video/mp4'})
  } catch(error) {
    if (output.state === 'started') await output.cancel().catch(()=>{})
    throw error
  } finally { runtime.exporting(false) }
}
