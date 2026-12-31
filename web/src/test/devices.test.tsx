import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { preferVp8, vp8First } from '../lib/codecs';
import { viewerKind } from '../lib/files';
import { shareablePhoto } from '../lib/photos';
import { FileViewer } from '../screens/chat/FileViewer';
import type { FileMeta } from '../lib/types';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const codec = (mimeType: string) => ({ mimeType, clockRate: 90000 });

describe('one video format for every device', () => {
  it('puts VP8 first and keeps the others as they were', () => {
    // An iPhone's own order.
    const list = ['video/H264', 'video/rtx', 'video/VP8', 'video/VP9'].map(codec);
    expect(vp8First(list).map((c) => c.mimeType)).toEqual(['video/VP8', 'video/H264', 'video/rtx', 'video/VP9']);
  });

  it('asks for it on video only, and lets a browser that can’t choose go on with the call', () => {
    const set = vi.fn();
    const line = (kind: string) => ({ receiver: { track: { kind } }, currentDirection: 'sendrecv', setCodecPreferences: set });
    vi.stubGlobal('RTCRtpReceiver', { getCapabilities: () => ({ codecs: [codec('video/H264'), codec('video/VP8')] }) });
    preferVp8({ getTransceivers: () => [line('audio'), line('video')] } as unknown as RTCPeerConnection);
    expect(set).toHaveBeenCalledTimes(1);
    expect(set.mock.calls[0][0][0].mimeType).toBe('video/VP8');
    set.mockImplementation(() => { throw new Error('not supported'); });
    expect(() => preferVp8({ getTransceivers: () => [line('video')] } as unknown as RTCPeerConnection)).not.toThrow();
  });
});

describe('iPhone photos', () => {
  const heic = new File(['x'], 'IMG_0042.HEIC', { type: 'image/heic' });

  it('are sent as JPEG, which every device can show', async () => {
    vi.stubGlobal('Image', class { src = ''; naturalWidth = 8064; naturalHeight = 6048; decode = async () => {}; });
    const draw = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: draw } as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob(['jpeg'], { type: 'image/jpeg' })));
    const out = await shareablePhoto(heic);
    expect(out.name).toBe('IMG_0042.jpg');
    expect(out.type).toBe('image/jpeg');
    expect(draw.mock.calls[0].slice(1)).toEqual([0, 0, 4096, 3072]);
  });

  it('are sent as they are from a device that can’t read them, like every other file', async () => {
    vi.stubGlobal('Image', class { src = ''; decode = async () => { throw new Error('unknown format'); }; });
    expect(await shareablePhoto(heic)).toBe(heic);
    const pdf = new File(['x'], 'a.pdf', { type: 'application/pdf' });
    expect(await shareablePhoto(pdf)).toBe(pdf);
  });
});

describe('files this device can’t play', () => {
  const file = (name: string, mime = 'application/octet-stream') => ({ id: 'f', name, mime, size: 1 }) as unknown as FileMeta;
  const show = async (f: FileMeta) => {
    vi.stubGlobal('fetch', async () => ({ ok: true, blob: async () => new Blob(['x']) }));
    const made = vi.spyOn(URL, 'createObjectURL');
    render(<FileViewer f={f} url="/x" />);
    await screen.findByLabelText(f.name).catch(() => screen.findByAltText(f.name));
    return (made.mock.calls[0][0] as Blob).type;
  };

  it('says so instead of showing an empty box', async () => {
    expect(viewerKind(file('IMG_1.heic'))).toBe('image');
    await show(file('IMG_1.heic'));
    fireEvent.error(screen.getByAltText('IMG_1.heic'));
    expect(screen.getByText(/can’t open this format here/)).toBeInTheDocument();
  });

  it('tells the browser what an unlabelled video is, and warns when only the sound plays', async () => {
    expect(await show(file('IMG_2.mov'))).toBe('video/quicktime');
    fireEvent(screen.getByLabelText('IMG_2.mov'), new Event('loadedmetadata'));
    await waitFor(() => expect(screen.getByText(/Only the sound plays/)).toBeInTheDocument());
  });
});
