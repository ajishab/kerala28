import { describe, expect, it, vi } from 'vitest';
import { shareInvite } from '../src/share';

const URL = 'https://kerala28.com/#/t/ABCD12';

describe('shareInvite', () => {
  it('prefers the native share sheet when available (the reliable iPhone path)', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const clipboard = { writeText: vi.fn() };
    const out = await shareInvite(URL, { nav: { share, clipboard } });
    expect(out).toBe('shared');
    expect(share).toHaveBeenCalledWith(expect.objectContaining({ url: URL }));
    expect(clipboard.writeText).not.toHaveBeenCalled(); // never a surprise copy after sharing
  });

  it('treats a dismissed share sheet as done — no fallback copy', async () => {
    const share = vi.fn().mockRejectedValue(new DOMException('cancelled', 'AbortError'));
    const clipboard = { writeText: vi.fn() };
    const out = await shareInvite(URL, { nav: { share, clipboard }, exec: () => true });
    expect(out).toBe('shared');
    expect(clipboard.writeText).not.toHaveBeenCalled();
  });

  it('falls back to the clipboard when there is no share sheet (desktop)', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const out = await shareInvite(URL, { nav: { clipboard: { writeText } } });
    expect(out).toBe('copied');
    expect(writeText).toHaveBeenCalledWith(URL);
  });

  it('a real share failure (not a dismissal) still copies', async () => {
    const share = vi.fn().mockRejectedValue(new Error('boom'));
    const writeText = vi.fn().mockResolvedValue(undefined);
    const out = await shareInvite(URL, { nav: { share, clipboard: { writeText } } });
    expect(out).toBe('copied');
    expect(writeText).toHaveBeenCalledWith(URL);
  });

  it('a rejected clipboard write falls through to the execCommand copy', async () => {
    const writeText = vi.fn().mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
    const exec = vi.fn().mockReturnValue(true);
    const out = await shareInvite(URL, { nav: { clipboard: { writeText } }, exec });
    expect(out).toBe('copied');
    expect(exec).toHaveBeenCalledWith(URL);
  });

  it('returns failed only when every path is unavailable', async () => {
    const out = await shareInvite(URL, { nav: {}, exec: () => false });
    expect(out).toBe('failed');
  });
});
