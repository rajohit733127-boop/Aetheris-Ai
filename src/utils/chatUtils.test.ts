import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildConversationTitle,
  buildExportText,
  buildSlidesFromMessages,
  cosineSimilarity,
  estimateTokens,
  filterConversations,
  sanitizeFilename,
  validateUploadFile,
} from './chatUtils';

test('cosineSimilarity computes exact similarity for orthogonal, identical, and opposite vectors', () => {
  assert.equal(Math.round(cosineSimilarity([1, 0, 0], [1, 0, 0]) * 1000), 1000);
  assert.equal(cosineSimilarity([1, 0, 0], [0, 1, 0]), 0);
  assert.equal(Math.round(cosineSimilarity([1, 0], [-1, 0]) * 1000), -1000);
  assert.equal(cosineSimilarity([], []), 0);
  assert.equal(cosineSimilarity([1, 2], [1]), 0);
});

test('estimateTokens returns sensible counts', () => {
  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens('   '), 0);
  assert.equal(estimateTokens('hello world'), 3);
});

test('sanitizeFilename normalizes arbitrary titles safely', () => {
  assert.equal(sanitizeFilename('Quantum Computing: 2026 Report!'), 'quantum-computing-2026-report');
  assert.equal(sanitizeFilename('***'), 'aetheris-chat');
});

test('buildConversationTitle trims and truncates long prompts', () => {
  assert.equal(buildConversationTitle('  Explain transformers  '), 'Explain transformers');
  const long = buildConversationTitle('A'.repeat(90));
  assert.equal(long.endsWith('...'), true);
  assert.equal(long.length <= 54, true);
});

test('filterConversations matches query, saved flag, and folder', () => {
  const sample = [
    { id: 1, folderId: 10, title: 'Rust Async Guide', model: 'gemini-helium', mode: 'coding', isSaved: true, createdAt: '', updatedAt: '' },
    { id: 2, folderId: 20, title: 'Paris Trip Plan', model: 'gemini-helium', mode: 'maps', isSaved: false, createdAt: '', updatedAt: '' },
  ];
  assert.equal(filterConversations(sample, 'rust').length, 1);
  assert.equal(filterConversations(sample, '', { savedOnly: true }).length, 1);
  assert.equal(filterConversations(sample, '', { folderId: 20 })[0].id, 2);
});

test('buildExportText includes title, credit, speaker labels, and content', () => {
  const out = buildExportText('My Chat', [
    { role: 'user', content: 'Hi' },
    { role: 'assistant', content: 'Hello there', model: 'gemini-helium', thinking: 'Greet back' },
  ]);
  assert.match(out, /Aetheris AI — My Chat/);
  assert.match(out, /Made by Rohit Roy/);
  assert.match(out, /Reasoning Summary/);
  assert.match(out, /Hello there/);
});

test('validateUploadFile accepts valid files and rejects empty/oversized/invalid files', () => {
  assert.equal(validateUploadFile({ name: 'notes.pdf', size: 1024, type: 'application/pdf' }).ok, true);
  assert.equal(validateUploadFile({ name: 'empty.txt', size: 0, type: 'text/plain' }).ok, false);
  assert.equal(validateUploadFile({ name: 'huge.pdf', size: 12 * 1024 * 1024, type: 'application/pdf' }).ok, false);
  assert.equal(validateUploadFile({ name: 'malware.exe', size: 100, type: 'application/octet-stream' }).ok, false);
});

test('buildSlidesFromMessages turns assistant responses into slide sections', () => {
  const slides = buildSlidesFromMessages('Research Deck', [
    { role: 'user', content: 'Compare solar vs wind' },
    { role: 'assistant', content: '# Key Findings\nSolar costs dropped rapidly.' },
  ]);
  assert.equal(slides.length, 2);
  assert.equal(slides[0].heading, 'Research Deck');
  assert.equal(slides[1].heading, 'Key Findings');
});
