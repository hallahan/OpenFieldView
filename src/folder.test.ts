import { describe, expect, it } from 'vitest';
import { oldAndroidChrome } from './folder';

describe('oldAndroidChrome', () => {
  it('spots Chrome for Android before 132, which closes when a folder is picked', () => {
    expect(oldAndroidChrome('Mozilla/5.0 (Linux; Android 14; TSC710 Build/UKQ1.231121.001) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.260 Mobile Safari/537.36')).toBe(131);
  });
  it('leaves newer Chrome, desktop Chrome and other browsers alone', () => {
    expect(oldAndroidChrome('Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36')).toBeUndefined();
    expect(oldAndroidChrome('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36')).toBeUndefined();
    expect(oldAndroidChrome('Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0')).toBeUndefined();
  });
});
