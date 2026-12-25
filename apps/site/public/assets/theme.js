// Sets the theme before first paint. A classic script in <head> (not a module), so there's no flash.
try { var p = localStorage.getItem('bb-theme') || 'auto'; document.documentElement.dataset.scheme = p === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : p; } catch (e) {}
