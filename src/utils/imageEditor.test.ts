import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_IMAGE_EDITS,
  buildCssFilterString,
  detectImageIntent,
  extractSvgFromText,
  normalizeEditRecipe,
  parseSvgDimensions,
  sanitizeSvg,
  svgToDataUrl,
} from './imageEditor.ts';

test('normalizeEditRecipe clamps out-of-range numbers and rejects bad colors/rotations', () => {
  const out = normalizeEditRecipe({
    brightness: 99,
    contrast: -5,
    saturation: 1.4,
    blur: 40,
    vignette: 0.5,
    tintColor: 'not-a-color',
    backgroundColor: '#123456',
    rotation: 45,
    textPosition: 'invalid',
    headline: 'Hello\nWorld',
  });
  assert.equal(out.brightness, 1.9);
  assert.equal(out.contrast, 0.3);
  assert.equal(out.saturation, 1.4);
  assert.equal(out.blur, 12);
  assert.equal(out.vignette, 0.5);
  assert.equal(out.tintColor, DEFAULT_IMAGE_EDITS.tintColor);
  assert.equal(out.backgroundColor, '#123456');
  assert.equal(out.rotation, 0);
  assert.equal(out.textPosition, 'none');
  assert.equal(out.headline, 'Hello World');
});

test('buildCssFilterString outputs valid filter syntax', () => {
  const filter = buildCssFilterString({
    ...DEFAULT_IMAGE_EDITS,
    brightness: 1.2,
    contrast: 1.1,
    saturation: 0.8,
    blur: 2,
    hueRotate: 30,
  });
  assert.match(filter, /brightness\(1\.20\)/);
  assert.match(filter, /contrast\(1\.10\)/);
  assert.match(filter, /saturate\(0\.80\)/);
  assert.match(filter, /hue-rotate\(30deg\)/);
  assert.match(filter, /blur\(2\.0px\)/);
});

test('detectImageIntent routes attached image redesigns and vector generation prompts', () => {
  assert.equal(detectImageIntent('Can you redesign this picture in dark mode?', true), 'edit_photo');
  assert.equal(detectImageIntent('Add a headline and brighten this photo', true), 'edit_photo');
  assert.equal(detectImageIntent('Turn this into a flat SVG logo', true), 'vector_design');
  assert.equal(detectImageIntent('Create a minimalist logo for a space startup', false), 'vector_design');
  assert.equal(detectImageIntent('Generate a poster for a tech conference', false), 'vector_design');
  assert.equal(detectImageIntent('Explain how consistent hashing works', false), null);
});

test('extractSvgFromText pulls SVG out of markdown code fences', () => {
  const raw = 'Here is your graphic:\n```svg\n<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="40"/></svg>\n```';
  const svg = extractSvgFromText(raw);
  assert.ok(svg?.startsWith('<svg'));
  assert.ok(svg?.endsWith('</svg>'));
});

test('sanitizeSvg strips scripts, event handlers, foreignObject, and external links while keeping valid SVG', () => {
  const dirty =
    '<?xml version="1.0"?><svg width="400" height="300" onload="alert(1)"><script>alert(2)</script><foreignObject><div>hi</div></foreignObject><image href="https://evil.test/x.png"/><rect width="400" height="300" fill="#1D4ED8" onclick="evil()"/></svg>';
  const clean = sanitizeSvg(dirty);
  assert.ok(!clean.includes('<script'));
  assert.ok(!clean.includes('<foreignObject'));
  assert.ok(!clean.includes('onload='));
  assert.ok(!clean.includes('onclick='));
  assert.ok(!clean.includes('https://evil.test'));
  assert.ok(clean.includes('xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(clean.includes('viewBox="0 0 400 300"'));
  assert.ok(clean.includes('<rect'));
  assert.ok(svgToDataUrl(dirty).startsWith('data:image/svg+xml;charset=utf-8,'));
});

test('parseSvgDimensions extracts viewBox dimensions safely', () => {
  assert.deepEqual(parseSvgDimensions('<svg viewBox="0 0 1200 630"></svg>'), {
    width: 1200,
    height: 630,
  });
});
