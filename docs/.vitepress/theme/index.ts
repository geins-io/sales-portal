import { defineComponent, h, onMounted, watch } from 'vue';
import { useData, type Theme } from 'vitepress';
import DefaultTheme from 'vitepress/theme';
import './mermaid.css';

// Mermaid 12 changed its defaults to the ELK layout, drop shadows and narrower
// boxes. The diagrams are written for these values, which were the defaults in 11.
const diagramStyle = {
  layout: 'dagre',
  look: 'classic',
  flowchart: { useMaxWidth: true, wrappingWidth: 200, minNodeWidth: 0 },
} as const;

// The default theme, plus a renderer that turns ```mermaid fences into diagrams.
const Layout = defineComponent({
  name: 'DocsLayout',
  setup() {
    const { isDark } = useData();

    onMounted(async () => {
      const { createMermaidRenderer } =
        await import('vitepress-mermaid-renderer');

      watch(
        isDark,
        (dark) => {
          createMermaidRenderer({
            ...diagramStyle,
            // `false` adds a toolbar with zoom, pan, fullscreen and download.
            static: true,
            theme: dark ? 'dark' : 'default',
          }).setToolbar({ showLanguageLabel: false });
        },
        { immediate: true },
      );
    });

    return () => h(DefaultTheme.Layout);
  },
});

export default { extends: DefaultTheme, Layout } satisfies Theme;
