---
title: "从零开始：构建全栈 AI 聊天室 (二) - Vibe Coding 与 Zustand 状态管理"
date: "2026-04-15"
tags: ["Next.js", "Zustand", "Tailwind CSS", "Vibe Coding"]
---

# 从零开始：构建全栈 AI 聊天室 (二) - Vibe Coding 与 Zustand 状态管理

欢迎回到本系列。在上一篇中，我们搭建好了 Monorepo 的骨架。今天，我们要聊聊一个最近非常流行的概念：**Vibe Coding（直觉式编程）**。

## 什么是 Vibe Coding？

Vibe Coding 并不意味着不写逻辑，而是**在逻辑完全闭环前，先让“感觉”对位**。在开发聊天室时，如果你一上来就去调试 WebSocket 握手，很可能会在枯燥的控制台日志中丧失热情。

相反，我们今天先做两件事：
1.  **定义状态**：用 Zustand 模拟真实的数据流。
2.  **打磨 UI**：用 Tailwind CSS 像素级复现一个流畅的聊天界面。

## 状态管理：为什么是 Zustand？

对于聊天室，我们需要频繁更新 `messages` 数组。Zustand 的 `set` 函数支持函数式更新，非常优雅：

```typescript
addMessage: (message) =>
  set((state) => ({ messages: [...state.messages, message] })),
```

我们在 `store/useChatStore.ts` 中预置了三条假数据，涵盖了系统消息、真人消息和 AI 助手。这让我们的页面一刷新就有“聊天”的氛围感。

## UI 核心细节

### 1. 自动滚动到底部
聊天记录变多时，自动滚动是刚需。我们使用了 `useEffect` 监听 `messages` 数组：

```typescript
useEffect(() => {
  if (scrollRef.current) {
    scrollRef.current.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: 'smooth',
    });
  }
}, [messages]);
```

### 2. 气泡区分
通过 Tailwind 的条件类，我们可以轻松区分左右气泡：
- **真人（Me）**：背景为 `indigo-600`，靠右对齐。
- **AI 助手**：带科技感的 `white` 背景加细微阴影，靠左对齐。

## 小结

今天我们不仅写了代码，还通过假数据验证了 UI 的交互体验。当你在输入框按下回车，看到气泡流畅地弹出并自动置底时，那种“成了”的感觉就是 Vibe Coding 的精髓。

下一篇，我们将**打通 Socket.io 实时通讯**，让两台电脑真的能通过这个界面聊起来！

敬请期待！
