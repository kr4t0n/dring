import autoprefixer from 'autoprefixer';
import tailwindcss from 'tailwindcss';

/**
 * Nodex primitives use native CSS `@layer components`. Tailwind CSS v3 treats
 * `@layer components` as a Tailwind directive and errors when a standalone CSS
 * file lacks `@tailwind components`. Moving nodex files into `@layer nx-components`
 * during `Once` (before Tailwind runs), paired with wrapping `@tailwind base/components/utilities`
 * inside native `@layer tw-base, nx-components, tw-components, tw-utilities` in `index.css`,
 * prevents unlayered Tailwind Preflight from overriding layered nodex primitives while
 * letting Tailwind utility overrides beat nodex component defaults.
 */
function scopeNodexLayers() {
  return {
    postcssPlugin: 'scope-nodex-layers',
    Once(root) {
      const file = root.source?.input?.file ?? '';
      if (!file.includes('/components/nodex/') && !file.includes('\\components\\nodex\\')) {
        return;
      }
      root.walkAtRules('layer', (atRule) => {
        if (atRule.params.trim() === 'components') {
          atRule.params = 'nx-components';
        }
      });
    },
  };
}
scopeNodexLayers.postcss = true;

export default {
  plugins: [scopeNodexLayers(), tailwindcss(), autoprefixer()],
};
