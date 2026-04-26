---
title: "从零开始：构建全栈 AI 聊天室 (二) - Zustand、界面状态与多会话前端建模"
date: "2026-04-24"
tags: ["Next.js", "Zustand", "Tailwind CSS", "Frontend Architecture"]
---

# 从零开始：构建全栈 AI 聊天室 (二) - Zustand、界面状态与多会话前端建模

欢迎回到本系列。真正开始写聊天室时，我做的第一件事不是连后端，而是先想清楚：**这个界面到底在管理什么状态？**

如果只把聊天室理解为一个 `messages[]` 列表，很快就会撞墙。因为这个项目从一开始就不是单一会话，而是同时包含：

- 世界大厅
- 私人 AI 会话
- 在线用户
- 当前用户资料
- 登录态
- AI 流式输出状态

所以前端状态设计必须一开始就有“多会话 + 多来源事件”的视角。

## 为什么是 Zustand？

对于这种实时更新频繁、事件来源很多的界面，Zustand 的优势非常明显：

1. 足够轻，不需要为样板代码付出额外心智成本。
2. 读写方式直观，适合消息追加、流式更新、会话切换。
3. 可以把 UI 状态、Socket 状态和用户状态统一收拢。

当前 `useChatStore` 已经不再是最初那种简单的 `messages` 仓库，而是一个完整的聊天域状态中心。

## 前端状态是怎么拆的？

以当前实现为例，Store 里主要维护这些维度：

```ts
publicConversation: Conversation | null;
privateConversations: Conversation[];
messagesByConversation: Record<string, Message[]>;
activeConversationId: string;
activeScope: 'public' | 'private';

myId: string;
myName: string;
myAvatar: string;
isInvisible: boolean;

onlineCount: number;
onlineUsers: OnlineUser[];
isAiTyping: boolean;

authStatus: 'loading' | 'authenticated' | 'unauthenticated';
accessToken: string;
```

这背后的建模思路很关键：

### 1. 消息按会话分桶，而不是只维护一个列表

这就是 `messagesByConversation` 的意义。  
因为“世界大厅”和“私人 AI 对话”本质上是两种完全不同的上下文，如果只维护一个当前列表，切换会话时会很快变乱。

### 2. 会话列表和消息列表分离

侧边栏需要的是会话摘要：标题、最后一条消息、时间。  
主区需要的是完整消息流。  
这两者更新频率和使用场景不同，所以应该拆开维护。

### 3. 用户身份不再只是 UI 标记

随着 Supabase Auth 接入，前端用户状态已经不只是“显示昵称”这么简单，而是直接决定：

- 是否能进入首页
- Socket 是否允许连接
- 是否能创建私有会话
- 是否能上传附件和头像

这也是为什么当前 Store 里新增了 `authStatus`、`accessToken` 以及 `setAuthenticatedSession` / `clearAuthenticatedSession` 这组动作。

## 一个容易忽视的点：会话预览如何保持正确？

聊天室不是只管“渲染消息”，还要保证侧边栏摘要实时正确。

所以在当前实现里，每次 `setConversationMessages`、`addMessage`、`updateMessage` 之后，都会同步刷新会话的：

- `lastMessage`
- `timestamp`
- `messageCount`

这样一来，列表排序、最近消息预览、未读氛围感都会自然成立。

## UI 层面的几个关键体验

### 自动滚动到底部

当消息变化或 AI 正在流式输出时，聊天区需要自动向下滚动：

```ts
useEffect(() => {
  if (scrollRef.current) {
    scrollRef.current.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: 'smooth',
    });
  }
}, [displayedMessages, isAiTyping]);
```

这里我比较在意的一点是：不仅消息新增要滚，AI 输入中也要滚。否则用户会看到“AI 还在写，但屏幕停住了”的违和感。

### 输入区不是一个普通 textarea

当前输入区已经承载了很多状态：

- 普通聊天输入
- 大厅中 `@惊蛰` 触发 AI
- 附件预览
- 上传中状态
- 表情面板展开

当一个输入框开始承载这些行为时，它其实已经不再是简单表单，而是整个聊天交互的控制台。

## 从“假数据驱动”到“真实数据驱动”

这个项目最初确实是先靠假数据和 Zustand 把感觉跑出来的。但现在前端状态已经升级成真正的系统边界：

- 页面初始化时，从后端拉会话概览
- 登录态由 `AuthBootstrap` 和 Supabase Session 驱动
- Socket 推送会直接写入 Store
- 头像和附件上传结果会回流到消息模型里

也就是说，Zustand 现在不再只是“临时模拟层”，而是前端对真实业务世界的本地投影。

下一篇，我们正式进入实时通讯部分：Socket.io 是如何和鉴权、多会话、在线状态一起工作的。
