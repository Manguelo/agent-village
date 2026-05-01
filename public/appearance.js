(function () {
  const fields = ['skin', 'hair', 'shirt', 'pant', 'shoe', 'accent'];
  const els = {};
  let defaults = null;
  let user = { username: 'unknown', hostname: 'localhost' };

  function $(id) { return document.getElementById(id); }

  function currentProfile() {
    const profile = {};
    for (const field of fields) profile[field] = els[field].value;
    profile.hairStyle = els.hairStyle.value;
    profile.shirtStyle = els.shirtStyle.value;
    profile.bottomStyle = els.bottomStyle.dataset.value || 'pants';
    profile.hasGlasses = els.hasGlasses.checked;
    return profile;
  }

  function setMessage(text, isError) {
    els.msg.textContent = text || '';
    els.msg.style.color = isError ? '#c75c4a' : '#f4c860';
  }

  function drawPreview(profile) {
    const canvas = els.preview;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    const sheet = window.PixelSprites.generateAgent(`${user.hostname}:${user.username}:preview`, profile);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(sheet.canvas, 0, 0, 16, 24, 0, 0, 16, 24);
  }

  function applyProfile(profile) {
    const p = profile || generatedProfile(`${user.hostname}:${user.username}:preview`);
    for (const field of fields) els[field].value = p[field];
    els.hairStyle.value = p.hairStyle;
    els.shirtStyle.value = p.shirtStyle || 'tee';
    setBottomStyle(p.bottomStyle || 'pants');
    els.hasGlasses.checked = !!p.hasGlasses;
    drawPreview(currentProfile());
  }

  function generatedProfile(seed) {
    const p = window.PixelSprites.agentPartsFor(seed, null);
    return {
      skin: p.skin,
      hair: p.hair,
      shirt: p.shirt,
      pant: p.pant,
      shoe: p.shoe,
      accent: p.accent,
      hairStyle: window.PixelSprites.HAIR_STYLE[p.hairStyle] || 'short',
      shirtStyle: p.shirtStyle || 'tee',
      bottomStyle: p.bottomStyle || 'pants',
      hasGlasses: p.hasGlasses,
    };
  }

  function setBottomStyle(value) {
    const next = window.PixelSprites.BOTTOM_STYLE.includes(value) ? value : 'pants';
    els.bottomStyle.dataset.value = next;
    for (const button of els.bottomStyle.querySelectorAll('button')) {
      button.classList.toggle('active', button.dataset.value === next);
    }
  }

  function fillSelect(select, options) {
    select.innerHTML = '';
    for (const value of options) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = value;
      select.appendChild(option);
    }
  }

  function fillBottomToggle(options) {
    els.bottomStyle.innerHTML = '';
    for (const value of options) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.value = value;
      button.textContent = value;
      button.addEventListener('click', () => {
        setBottomStyle(value);
        drawPreview(currentProfile());
      });
      els.bottomStyle.appendChild(button);
    }
  }

  function randomProfile() {
    return generatedProfile(`${Date.now()}:${Math.random()}`);
  }

  async function load() {
    const res = await fetch('/api/appearance');
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.reason || 'load failed');
    defaults = data.defaults;
    user = data.user || user;
    els.identity.textContent = `${user.username}@${user.hostname}`;
    fillSelect(els.hairStyle, data.options.hairStyle);
    fillSelect(els.shirtStyle, data.options.shirtStyle);
    fillBottomToggle(data.options.bottomStyle);
    applyProfile(data.appearance);
    setMessage(data.appearance ? 'Saved look loaded.' : 'Using normal generated sprites.');
  }

  async function save() {
    setMessage('Saving...');
    const res = await fetch('/api/appearance', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appearance: currentProfile() }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.reason || 'save failed');
    applyProfile(data.appearance);
    setMessage('Saved. The next heartbeat will update the hub.');
  }

  async function reset() {
    setMessage('Resetting...');
    const res = await fetch('/api/appearance', { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.reason || 'reset failed');
    applyProfile(data.appearance);
    setMessage('Reset. The publisher will return to normal generated sprites.');
  }

  function init() {
    for (const field of fields) els[field] = $(field);
    els.hairStyle = $('hairStyle');
    els.shirtStyle = $('shirtStyle');
    els.bottomStyle = $('bottomStyle');
    els.hasGlasses = $('hasGlasses');
    els.preview = $('preview');
    els.identity = $('identity');
    els.msg = $('msg');

    for (const field of fields) els[field].addEventListener('input', () => drawPreview(currentProfile()));
    els.hairStyle.addEventListener('change', () => drawPreview(currentProfile()));
    els.shirtStyle.addEventListener('change', () => drawPreview(currentProfile()));
    els.hasGlasses.addEventListener('change', () => drawPreview(currentProfile()));
    $('save').addEventListener('click', () => save().catch(e => setMessage(e.message, true)));
    $('reset').addEventListener('click', () => reset().catch(e => setMessage(e.message, true)));
    $('randomize').addEventListener('click', () => {
      applyProfile(randomProfile());
      setMessage('Randomized. Save to use this look.');
    });

    load().catch(e => setMessage(e.message, true));
  }

  window.addEventListener('DOMContentLoaded', init);
})();
