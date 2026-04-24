---
title: "从零开始：构建全栈 AI 聊天室 (四) - AI 流式输出与滑动窗口上下文"
date: "2026-04-15"
tags: ["AI", "OpenAI", "Streaming", "Fullstack"]
---

# 从零开始：构建全栈 AI 聊天室 (四) - AI 流式输出与滑动窗口上下文

终于到了系列的大结局！今天我们要给聊天室注入“灵魂”：接入第三方 AI API，并实现像 ChatGPT 那样丝滑的打字机效果。

## 流式渲染 (Streaming) 的原理

为什么 AI 聊天需要流式？因为大模型生成完整回复可能需要数秒甚至更久。如果等全部生成完再显示，用户体验会非常糟糕。

**流式输出** 就像是“一边写一边读”。服务端每生成一个字，就通过 Socket 实时发给前端。

### 后端实现：异步迭代器

在 Node.js 24 中，我们可以利用 `for await...of` 轻松处理 OpenAI 的流：

```typescript
const stream = await openai.chat.completions.create({
  model: "gpt-3.5-turbo",
  messages: history,
  stream: true,
});

for await (const chunk of stream) {
  const content = chunk.choices[0]?.delta?.content || "";
  io.emit('ai_stream_chunk', { id: aiMsgId, chunk: content, isFinal: false });
}
```

## 上下文管理：滑动窗口 (Sliding Window)

AI 需要知道之前的对话内容才能理解语境。但如果把所有历史记录都发过去，Token 消耗会呈爆炸式增长。

我们采用 **滑动窗口** 策略：只保留最近 15 条消息。这样既保证了 AI 的短时记忆，又控制了成本。

## 前端实现：打字机效果

在 `useSocket.ts` 中，我们监听 `ai_stream_chunk` 事件。每当收到一个 chunk，就找到对应的消息并追加内容：

```typescript
socket.on('ai_stream_chunk', (data) => {
  const existingMsg = state.messages.find(m => m.id === data.id);
  updateMessage(data.id, existingMsg.content + data.chunk, !data.isFinal);
});
```

我们在 UI 上添加了一个闪烁的游标：
```tsx
{msg.isStreaming && <span className="inline-block w-1.5 h-4 ml-1 bg-indigo-400 animate-pulse" />}
```

## 全系列总结

回顾这四篇文章，我们从**架构设计**出发，通过 **Vibe Coding** 打磨 UI，利用 **Socket.io** 打通全栈，最后接入 **AI 流式输出**。

这个项目不仅仅是一个聊天室，它涵盖了现代全栈开发的多个核心命题：
- Monorepo 的包管理与类型共享。
- 响应式 UI 与高效的状态管理。
- WebSocket 实时通讯的生命周期。
- AI 接口的代理、流式转换与上下文控制。

希望这个系列能带给你启发。代码已就绪，快去构建你自己的 AI 空间吧！

我是 yushenjian，我们下一个项目见。
