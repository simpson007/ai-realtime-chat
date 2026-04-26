---
title: "从零开始：构建全栈 AI 聊天室 (一) - 架构设计、Monorepo 与可演进的技术选型"
date: "2026-04-24"
tags: ["Next.js", "Express", "TypeScript", "Monorepo", "Architecture"]
---

# 从零开始：构建全栈 AI 聊天室 (一) - 架构设计、Monorepo 与可演进的技术选型

你好，我是 yushenjian。这个系列想完整记录一个“真人 + AI 混合聊天室”是怎么从想法一步步长成真实产品的。

如果你今天打开仓库，会发现它已经不只是一个 Demo 界面，而是一套完整的全栈工程：

- 前端：Next.js App Router
- 后端：Express + Socket.io + TypeScript
- 状态管理：Zustand
- 共享类型：`packages/shared`
- 数据与身份：Supabase Auth / Database / Storage

但一开始，我们先做的并不是把所有基础设施一次性堆满，而是先搭出一个**足够轻、又能持续演进**的骨架。

## 为什么先用 Monorepo？

这个项目有一个非常鲜明的特点：前后端会频繁共享数据结构。

比如一条消息，在前端要渲染，在后端要落库，在 Socket 事件里要广播，在 AI 流式返回时还要持续更新。如果这些类型分散在多个仓库里，项目很快就会进入“改一处炸三处”的状态。

所以我从第一天就把它放进 Monorepo：

```text
apps/
  frontend/
  backend/
packages/
  shared/
```

这样做的直接收益是：

1. 聊天消息、会话、附件这些模型可以前后端共用。
2. 前后端接口改动时，类型错误会在开发阶段尽早暴露。
3. 项目从“前端工程 + 后端工程”变成“一套协同演进的系统”。

## 核心设计：类型驱动开发

在这个项目里，共享类型不是附属品，而是主骨架。

例如当前的 `packages/shared/types/chat.ts` 里，消息模型已经不仅包含文本，还包含会话归属、发送者身份和附件信息：

```ts
export interface Message {
  id: string;
  conversationId: string;
  conversationScope: 'public' | 'private';
  senderId?: string;
  senderType: 'user' | 'ai' | 'system';
  senderName: string;
  senderAvatar?: string;
  content: string;
  timestamp: number;
  isStreaming: boolean;
  attachment?: Attachment;
}
```

这里每个字段都不是“先加上再说”，而是服务于后续的产品演进：

- `conversationId` / `conversationScope`：支持世界大厅和私人 AI 会话并存。
- `senderId`：为真实用户体系、多端同步和权限控制做准备。
- `isStreaming`：为 AI 打字机效果提供统一状态。
- `attachment`：为对象存储接入预留出口。

## 为什么现在选择 Supabase？

这个系列最初的前几步更偏向“把产品感觉跑出来”，但当项目进入真实部署阶段，几个问题会立刻出现：

1. SQLite 更适合单机，不适合多机部署。
2. 本地伪登录不能承载正式身份和权限系统。
3. 附件如果继续走 Data URL 或本地文件，扩展性会很差。
4. 数据如果和单台服务器强绑定，迁移和备份都很痛苦。

所以当前版本已经把底层切到 Supabase：

- Auth：正式登录、注册、会话管理
- Postgres：聊天、会话、资料、配置
- Storage：头像和附件对象存储

这一步不是“为了流行而上云”，而是为了让系统具备三个关键能力：

1. 用户体系
2. 多机部署
3. 数据独立于应用服务器

## 这篇的重点，不是“搭好所有功能”

我一直很喜欢一种构建方式：**先保证方向对，再逐步提高系统上限**。

所以这个系列不会假装项目从第一天起就拥有所有能力，而是会诚实地记录演进过程：

1. 先搭骨架
2. 再跑通 UI
3. 再打通实时通讯
4. 再接入 AI
5. 最后把登录、权限、对象存储和正式部署能力补齐

这也是我理解的工程感：不是一开始就求完美，而是每一步都给下一步留下空间。

下一篇，我们来看前端层面最重要的一步：如何用 Zustand 和组件结构把聊天室的“状态感”和“氛围感”先做出来。
