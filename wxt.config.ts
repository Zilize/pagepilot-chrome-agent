import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: {
    name: 'PagePilot',
    description:
      'Chrome Side Panel AI Browser Agent: converse naturally, inspect pages, and execute multi-step browser tasks with clear visibility and control.',
    version: '1.0.0',
    permissions: [
      'sidePanel',
      'tabs',
      'activeTab',
      'scripting',
      'storage',
      'clipboardWrite',
    ],
    host_permissions: ['<all_urls>'],
    action: {
      default_title: 'PagePilot',
    },
    side_panel: {
      default_path: 'sidepanel.html',
    },
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    },
  },
});
