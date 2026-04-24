---
title: "从零开始：构建全栈 AI 聊天室 (三) - Socket.io 实时通讯与全栈联调"
date: "2026-04-15"
tags: ["Socket.io", "WebSocket", "Fullstack", "Next.js"]
---

# 从零开始：构建全栈 AI 聊天室 (三) - Socket.io 实时通讯与全栈联调

界面做好了，状态也跑通了，现在我们要为它注入灵魂：**实时通讯**。

## 为什么是 WebSocket？

在聊天室场景中，传统的 HTTP 轮询（Polling）就像是每隔一秒问服务端：“有新消息吗？”这不仅低效，还会给服务器带来巨大压力。

而 WebSocket 提供了一个全双工的持久连接。一旦建立，服务端可以主动推送消息给客户端。这正是“实时”二字的真谛。

## 后端联调：Socket.io 的魅力

在 Express 后端，我们引入了 `socket.io`。它的广播功能极其强大：

```typescript
io.on('connection', (socket) => {
  socket.on('client_send_message', (data) => {
    const newMessage = {
      ...data,
      id: uuidv4(),
      timestamp: Date.now(),
    };
    // 广播给所有人，包括发送者
    io.emit('server_broadcast_message', newMessage);
  });
});
```

注意，我们在这里使用了 `uuid` 库为每条消息生成唯一的 ID，并加上了服务端时间戳，这对于多端同步至关重要。

## 前端生命周期管理

在 Next.js 中管理 Socket 连接需要一点技巧。我们编写了一个自定义 Hook `useSocket`，利用 `useEffect` 来管理连接的生命周期：

```typescript
useEffect(() => {
  const socket = io('http://localhost:3001');
  
  socket.on('server_broadcast_message', (message) => {
    addMessage(message);
  });

  return () => {
    socket.disconnect(); // 防止重复连接和内存泄漏
  };
}, [addMessage]);
```

## 处理跨域（CORS）

这是全栈开发中最常见的坑。前端跑在 3000 端口，后端跑在 3001 端口。默认情况下，浏览器会拦截这种请求。我们需要在 Socket.io 的初始化配置中明确允许来自 3000 端口的连接。

## 成果展示

现在，你可以打开两个浏览器窗口。在其中一个窗口输入消息，另一个窗口会即时弹出消息。那种数据在多端流动的快感，就是后端开发的魅力所在。

下一篇，我们将进入终极阶段：**接入第三方 AI 并实现流式输出**。我们要让聊天室里的 AI 助手真的能“动”起来！

敬请期待！
