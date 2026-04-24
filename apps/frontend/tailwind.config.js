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
        primary: {
          DEFAULT: '#7C3AED',
          light: '#A78BFA',
          dark: '#5B21B6',
          100: '#F3E8FF',
          50: '#F5F3FF',
        },
        sidebar: {
          bg: '#FFFFFF',
          item: '#F3F4F6',
          active: '#F5F3FF',
        },
        chat: {
          bg: '#F9FAFB',
          bubble: {
            user: '#7C3AED',
            ai: '#FFFFFF',
          }
        }
      },
      borderRadius: {
        '2xl': '1rem',
        '3xl': '1.5rem',
        '4xl': '2rem',
      }
    },
  },
  plugins: [],
}
