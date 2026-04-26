/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/hooks/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        brand: {
          primary: '#2A5243',    // 深黛绿
          secondary: '#4A7862',  // 柔和青
          light: '#E6EDE8',      // 浅灰绿
          bg: '#F5F7F6',         // 侧边栏背景
          chat: '#FFFFFF',       // 主聊天区背景
          bubble: {
            user: '#2A5243',
            ai: '#F0F4F2',
          },
          text: {
            title: '#1A2522',    // 极深墨绿
            body: '#33413E',     // 深灰绿
            sub: '#8A9A95',      // 次要辅助文字
          }
        },
        primary: {
          DEFAULT: '#2A5243',
          light: '#4A7862',
          dark: '#1A2522',
          100: '#E6EDE8',
          50: '#F0F4F2',
        },
      },
      borderRadius: {
        'xl': '8px',
        '2xl': '12px',
        '3xl': '16px',
      }
    },
  },
  plugins: [],
}
