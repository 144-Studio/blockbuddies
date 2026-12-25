// v1.5: "Hand it to your agent" on /setup/<key> pages. The prompt names this page's guide (/setup/<key>.md) and the
// buddy's name, which follows the name field and ?name= but only through safeName (assets/prompt.js): anything
// else gives the default buddy, and nothing typed is echoed. One button copies it; the label reads "Copied ✓" for
// 1.5s and a polite live region says so. No inline script: setup.js imports this module.
import { promptFor } from './prompt.js';

const box = document.querySelector('[data-bb-prompt]');
if (box) {
  const { key, label } = box.dataset, base = location.hostname === '127.0.0.1' ? location.origin : 'https://blockbuddies.io';   // a preview names the live guide
  const field = document.querySelector('[data-bb-name]'), btn = document.querySelector('[data-bb-copyprompt]');
  const live = document.querySelector('[data-bb-prompt-live]');
  const fromUrl = new URLSearchParams(location.search).get('name');
  // until the person types, the raw ?name= goes through the filter (setup.js tidies it into the field: "@bob" → "Bob",
  // which must not launder a handle or a URL into the prompt)
  let typed = false;
  const set = () => { box.textContent = promptFor({ key, label, name: typed ? field.value.trim() : fromUrl, base }); };
  set();
  let t = 0;
  field?.addEventListener('input', () => { typed = true; clearTimeout(t); t = setTimeout(set, 120); });

  const copy = async text => {
    try { await navigator.clipboard.writeText(text); return true; } catch {}
    // no async clipboard (an old browser, or no permission): select the prompt and use the legacy command
    const r = document.createRange(); r.selectNodeContents(box);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    try { return document.execCommand('copy'); } catch { return false; } finally { s.removeAllRanges(); }
  };
  let back = 0;
  btn?.addEventListener('click', async () => {
    const ok = await copy(box.textContent);
    btn.textContent = ok ? 'Copied ✓' : 'Select and copy';
    if (live) live.textContent = ok ? 'Prompt copied.' : 'Couldn’t copy. Select the prompt and copy it.';
    clearTimeout(back);
    back = setTimeout(() => { btn.textContent = 'Copy prompt'; if (live) live.textContent = ''; }, 1500);
  });
}
