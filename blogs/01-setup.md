---
title: "从零开始：构建全栈 AI 聊天室 (一) - 架构设计与环境初始化"
date: "2026-04-15"
tags: ["Next.js", "Express", "TypeScript", "Monorepo"]
---

# 从零开始：构建全栈 AI 聊天室 (一) - 架构设计与环境初始化

你好，我是 yushenjian。今天我们要开启一个激动人心的项目：从零开发一个“真人+AI混合多人聊天室”。

## 为什么选择这个技术栈？

在项目启动之初，作为架构师，我必须为未来的扩展性和开发效率负责。以下是我的选择：

1.  **Frontend: Next.js (App Router)** - 现代 Web 开发的首选，App Router 带来了更简洁的路由管理和更好的性能。
2.  **State Management: Zustand** - 相比 Redux，它更轻量、更符合直觉，非常适合实时聊天这种状态频繁更新的场景。
3.  **Backend: Express + TypeScript** - 保持后端的灵活性和简洁性，同时利用 TS 确保类型安全。
4.  **Monorepo: NPM Workspaces** - 这也是我这次特别想分享的一点。

## 核心设计：类型驱动开发

在全栈项目中，最痛苦的莫过于前后端模型不一致。为此，我们设计了 `packages/shared/` 目录，专门存放共享的类型。

### `types/chat.ts` 的思考

```typescript
export interface Message {
  id: string;
  senderType: 'user' | 'ai' | 'system';
  senderName: string;
  content: string;
  timestamp: number;
  isStreaming: boolean;
}
```

- **id**: 使用 UUID 确保每条消息的唯一性。
- **senderType**: 区分真人、AI 和系统提示消息。
- **isStreaming**: 这是为了后续实现 AI 的“打字机效果”预留的标志位。当 AI 正在流式输出时，我们可以通过这个状态在 UI 上实时追加文本。

## 迈出第一步

今天我们已经完成了 Monorepo 的骨架搭建，并启动了极简的 Express 后端。

接下来，我们将进入**阶段二：Next.js 静态 UI 与状态管理**。我们将暂时不连接后端，而是先用 Zustand 和假数据把那个极具科技感的聊天界面“磨”出来。

这就是 Vibe Coding 的核心：先凭直觉和交互打动自己，再去打通背后的管道。

敬请期待！
