// Injected into the previewed page's main world when visual selection is turned on, so it can
// read framework dev metadata (React fiber names, Vue __file, Svelte __svelte_meta). Results
// go through the preview preload bridge and are validated in the main process.

export const INSPECTOR_SCRIPT = String.raw`(() => {
  if (window.__kaiideInspector) return 'ready';
  const bridge = window.kaiidePreview;
  let enabled = false;
  let selected = null;
  const box = document.createElement('div');
  const tag = document.createElement('div');
  const sel = document.createElement('div');
  const base = 'position:fixed;pointer-events:none;z-index:2147483646;display:none;box-sizing:border-box;';
  box.style.cssText = base + 'border:1px solid #E5484D;background:rgba(229,72,77,.08);';
  sel.style.cssText = base + 'border:2px solid #E5484D;';
  tag.style.cssText = base + 'background:#CE2C31;color:#fff;font:500 11px/1.6 system-ui,sans-serif;padding:0 6px;white-space:nowrap;border-radius:2px;';
  const mount = () => { if (!box.isConnected) document.documentElement.append(box, sel, tag); };

  const cssPath = (el) => {
    const parts = [];
    while (el && el.nodeType === 1 && parts.length < 6) {
      let p = el.tagName.toLowerCase();
      if (el.id) { parts.unshift(p + '#' + CSS.escape(el.id)); break; }
      const cls = [...el.classList].slice(0, 2).map((c) => '.' + CSS.escape(c)).join('');
      const parent = el.parentElement;
      if (parent) {
        const same = [...parent.children].filter((c) => c.tagName === el.tagName);
        if (same.length > 1) p += ':nth-of-type(' + (same.indexOf(el) + 1) + ')';
      }
      parts.unshift(p + cls);
      el = el.parentElement;
    }
    return parts.join(' > ');
  };

  const component = (el) => {
    try {
      for (let node = el; node; node = node.parentElement) {
        const vue = node.__vueParentComponent;
        if (vue && vue.type) return { name: vue.type.name || vue.type.__name || 'Anonymous', framework: 'Vue', file: vue.type.__file || null };
        const sv = node.__svelte_meta;
        if (sv && sv.loc) return { name: (sv.loc.file || '').split('/').pop().replace('.svelte', ''), framework: 'Svelte', file: sv.loc.file || null };
        const key = Object.keys(node).find((k) => k.startsWith('__reactFiber$'));
        if (key) {
          for (let f = node[key]; f; f = f.return) {
            const t = f.type;
            if (typeof t === 'function' && (t.displayName || t.name)) {
              const src = f._debugSource;
              return { name: t.displayName || t.name, framework: 'React', file: src && src.fileName ? src.fileName : null };
            }
          }
          return null;
        }
      }
    } catch (e) {}
    return null;
  };

  const accessibleName = (el) => {
    const label = el.getAttribute('aria-label');
    if (label) return label;
    const by = el.getAttribute('aria-labelledby');
    if (by) { const t = document.getElementById(by); if (t) return t.textContent.trim().slice(0, 200); }
    if (el.tagName === 'IMG') return el.getAttribute('alt');
    if (el.labels && el.labels[0]) return el.labels[0].textContent.trim().slice(0, 200);
    const t = (el.innerText || '').trim();
    return t ? t.slice(0, 200) : null;
  };

  const describe = (el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const keys = ['display','position','width','height','margin','padding','color','background-color','background-image','font-family','font-size','font-weight','line-height','letter-spacing','text-align','border','border-radius','box-shadow','gap','flex-direction','justify-content','align-items','grid-template-columns','opacity','z-index'];
    const styles = {};
    for (const k of keys) { const v = cs.getPropertyValue(k); if (v && v !== 'none' && v !== 'normal' && v !== 'auto' && v !== '0px') styles[k] = v.slice(0, 500); }
    const attributes = {};
    for (const a of ['href','src','alt','type','name','role','aria-label','placeholder','title','for','data-testid']) { const v = el.getAttribute(a); if (v !== null) attributes[a] = v.slice(0, 1000); }
    return {
      tag: el.tagName.toLowerCase(),
      id: el.id || null,
      classes: [...el.classList].slice(0, 64),
      text: (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 2000),
      selector: cssPath(el),
      route: location.pathname + location.hash,
      url: location.href,
      rect: { x: r.x, y: r.y, width: r.width, height: r.height },
      styles,
      attributes,
      accessibility: { role: el.getAttribute('role') || el.tagName.toLowerCase(), name: accessibleName(el) },
      component: component(el),
      sourceCandidates: []
    };
  };

  const place = (el, b, withTag) => {
    const r = el.getBoundingClientRect();
    b.style.display = 'block';
    b.style.left = r.left + 'px'; b.style.top = r.top + 'px';
    b.style.width = r.width + 'px'; b.style.height = r.height + 'px';
    if (withTag) {
      tag.style.display = 'block';
      tag.textContent = el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + ' · ' + Math.round(r.width) + ' × ' + Math.round(r.height);
      tag.style.left = Math.max(0, r.left) + 'px';
      tag.style.top = Math.max(0, r.top - 20) + 'px';
    }
  };

  const onMove = (e) => { if (!enabled) return; const el = e.target; if (!(el instanceof Element) || el === box || el === tag) return; place(el, box, true); };
  const onClick = (e) => {
    if (!enabled) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    const el = e.target;
    if (!(el instanceof Element)) return;
    selected = el;
    place(el, sel, false);
    try { bridge && bridge.report(JSON.stringify(describe(el))); } catch (err) {}
  };
  const onKey = (e) => { if (enabled && e.key === 'Escape') { set(false); try { bridge && bridge.cancel(); } catch (err) {} } };
  const onScroll = () => { if (selected && selected.isConnected) place(selected, sel, false); else sel.style.display = 'none'; };

  const set = (on) => {
    enabled = on; mount();
    document.documentElement.style.cursor = on ? 'crosshair' : '';
    if (!on) { box.style.display = 'none'; tag.style.display = 'none'; }
  };
  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', onScroll);
  window.__kaiideInspector = { set, select: (selector) => { const el = document.querySelector(selector); if (!el) return false; selected = el; mount(); place(el, sel, false); bridge && bridge.report(JSON.stringify(describe(el))); return true; }, clear: () => { selected = null; sel.style.display = 'none'; } };
  return 'ready';
})()`
