import { createServer } from 'node:http'

const server = createServer((request, response) => {
  if (request.method !== 'POST' || request.url !== '/api/desktop-studio/usage') {
    response.writeHead(404).end()
    return
  }
  let size = 0
  request.on('data', data => {
    size += data.length
    if (size > 1024 && !response.headersSent) response.writeHead(413).end()
  })
  request.on('end', () => {
    if (!response.headersSent) response.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}')
  })
})

server.listen(39177, '127.0.0.1', () => console.log('开发版启用服务：http://127.0.0.1:39177'))
