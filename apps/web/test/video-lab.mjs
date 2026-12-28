import { chromium } from '@playwright/test';
import { preview } from 'vite';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { api, isolatedDatabase } from '../../../test/dist/support.js';

export async function exercise(env, onsite = false) {
  let cleanup;
  const { config, cleanups, db } = await isolatedDatabase(
    { after: (fn) => (cleanup = fn) },
    'care',
  );
  try {
    const app = await api({
      ...config,
      scribe: env.SCRIBE_MODEL_DIR
        ? { dir: env.SCRIBE_MODEL_DIR, url: env.LIVEKIT_WS_URL }
        : undefined,
      sampleSchedule: true,
      video: {
        apiUrl: env.LIVEKIT_API_URL,
        wsUrl: env.LIVEKIT_WS_URL,
        key: env.LIVEKIT_API_KEY,
        secret: env.LIVEKIT_API_SECRET,
      },
    });
    cleanups.push(() => app.close());
    await app.listen(0, '127.0.0.1');
    const gateway = await preview({
      root: 'apps/web',
      configFile: false,
      envDir: false,
      preview: {
        host: '127.0.0.1',
        port: 0,
        proxy: { '/api/': { target: await app.getUrl(), rewrite: (p) => p.slice(4) } },
      },
    });
    cleanups.push(() => gateway.close());
    const origin = 'http://127.0.0.1:' + gateway.httpServer.address().port;
    const portal = async (role) => {
      const audio = role === 'patient' ? env.PATIENT_WAV : env.CLINICIAN_WAV;
      const browser = await chromium.launch({
        chromiumSandbox: true,
        args: [
          '--use-fake-device-for-media-stream',
          '--use-fake-ui-for-media-stream',
          ...(audio ? ['--use-file-for-fake-audio-capture=' + audio] : []),
        ],
      });
      cleanups.push(() => browser.close());
      const ctx = await browser.newContext({
        viewport:
          role === 'patient' ? { width: 390, height: 844 } : { width: 1200, height: 880 },
      });
      const page = await ctx.newPage();
      // Observe real peer connections without replacing media or signalling.
      await page.addInitScript(() => {
        const connections = [];
        window.RTCPeerConnection = class extends window.RTCPeerConnection {
          constructor(...args) {
            super(...args);
            connections.push(this);
          }
        };
        window.disconnected = () =>
          connections.length > 0 && connections.every((c) => c.connectionState === 'closed');
        window.receiving = async () => {
          let audio = false,
            video = false;
          for (const peer of connections) {
            if (peer.connectionState !== 'connected') continue;
            const stats = await peer.getStats();
            stats.forEach((s) => {
              if (s.type !== 'inbound-rtp') return;
              if (s.kind === 'audio' && s.packetsReceived > 10 && s.totalAudioEnergy > 0)
                audio = true;
              if (s.kind === 'video' && s.framesDecoded > 5) video = true;
            });
          }
          return audio && video;
        };
      });
      const call = async (path, data, status = 201) => {
        const reply = await ctx.request.fetch(origin + '/api' + path, {
          method: data ? 'POST' : 'GET',
          data,
          headers: { origin, 'x-clinic': 'north', 'x-careflow-portal': role },
          maxRedirects: 0,
        });
        assert.equal(reply.status(), status, path.split('/').at(-1));
        return status === 204 ? null : reply.json();
      };
      const button = (name) => page.getByRole('button', { name, exact: true });
      return { page, call, button, click: async (name) => button(name).click() };
    };
    const p = await portal('patient'),
      d = await portal('clinician');
    const credentials = {
      handle: 'p_demo_' + randomUUID().slice(0, 7),
      password: randomUUID(),
    };
    await p.call('/patients', { name: 'Alex Morgan', ...credentials });
    const patient = await p.call('/auth/session', credentials);
    const doctor = await d.call('/auth/session', {
      handle: 'doctor',
      password: config.passwords.doctor,
    });
    const catalogue = await p.call('/care-catalogue', undefined, 200);
    const video = catalogue.services[0].options.find(
      (option) => option.mode === (onsite ? 'in_person' : 'video'),
    );
    const [slot] = await p.call(
      '/slots?doctorId=' + doctor.id + '&optionId=' + video.id,
      undefined,
      200,
    );
    const visit = await p.call('/appointments', {
      slotId: slot.id,
      patientId: patient.id,
      optionId: video.id,
      quote: video.quote,
    });
    if (onsite) {
      await p.page.goto(origin + '/patient');
      await p.click('Check in at practice');
      await p.page.getByRole('dialog').getByText(video.location.address).waitFor();
      await p.click('Yes, I’m here');
      await p.page.getByText(/Please take a seat/).waitFor();
      await d.page.goto(origin + '/clinician?view=waiting');
      await d.click('Call from reception');
      await p.page.getByText(/Please meet your clinician/).waitFor();
      await d.click('Start consultation');
      await d.click('Ask for consent');
      await p.page.getByText(/One microphone on the clinician/).waitFor();
      assert.equal(await d.button('Start microphone').count(), 0);
      await p.click('Allow AI notes');
      await d.click('Start microphone');
      await d.page
        .getByRole('list', { name: 'Latest speech' })
        .getByText('Room', { exact: true })
        .first()
        .waitFor();
      await d.click('Prepare SOAP worksheet');
      assert.match(
        await d.page.getByLabel('Review draft').inputValue(),
        /Room .*Subjective.*Objective.*Assessment.*Plan/s,
      );
      assert.equal(await p.page.getByText('Live transcript').count(), 0);
      await p.click('Withdraw consent');
      await d.page.waitForFunction(() => window.disconnected());
      assert.equal(await d.page.getByLabel('Review draft').count(), 0);
      await d.page
        .getByLabel('Internal notes', { exact: true })
        .fill('Synthetic manual review');
      await d.click('For patient');
      await d.page
        .getByLabel('Consultation summary', { exact: true })
        .fill('Synthetic summary');
      await d.click('Save draft');
      await d.click('Complete consultation');
      await d.click('Yes, complete consultation');
      await p.page.getByText('Consultation complete', { exact: true }).waitFor();
      assert.equal((await db.query('SELECT * FROM invoices')).length, 1);
      console.log(
        'In-person check-in, single room mic, withdrawal, manual completion and one invoice verified.',
      );
      return;
    }
    const path = '/appointments/' + visit.id + '/video/';
    const arrival = await p.call('/appointments/' + visit.id + '/check-in', {
      expectedVersion: 1,
    });
    await p.call(path + 'join', arrival, 409);
    await d.page.goto(origin + '/clinician?view=waiting');
    await d.click('Call patient');
    await d.click('Start consultation');
    await p.page.goto(origin + '/patient?view=waiting');
    await p.call(path + 'join', arrival, 409);
    await p.click('Check devices');
    await p.button('Waiting for clinician').waitFor();
    await d.click('Check devices');
    await d.click('Join video');
    await d.button('Leave video').waitFor();
    await p.click('Join video');
    const peers = [p, d];
    async function verifyMedia() {
      for (const { page } of peers) {
        await page.waitForFunction(() => window.receiving());
        await page.waitForFunction(
          () =>
            document.querySelector('video[aria-label="Remote camera"]')?.videoWidth > 0 &&
            document.querySelector('audio')?.currentTime > 0,
        );
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
    }
    await verifyMedia();
    const remote = await d.page.locator('video[aria-label="Remote camera"]').elementHandle();
    for (const layout of ['Video focus', 'Chart focus', 'Split view']) {
      await d.click(layout);
      assert(await remote.evaluate((node) => node.isConnected && node.videoWidth > 0));
      await verifyMedia();
    }
    console.log(
      'Two isolated portals received decoded video and non-silent audio via LiveKit.',
    );
    await d.click('Ask for consent');
    await p.click('Allow AI notes');
    await d.page.getByText(/The patient allowed AI notes/).waitFor();
    if (env.SCRIBE_MODEL_DIR) {
      await d.page.getByText('Transcribing', { exact: true }).waitFor();
      const transcript = d.page.getByRole('list', { name: 'Latest speech' });
      for (const role of ['Clinician', 'Patient'])
        await transcript.getByText(role, { exact: true }).first().waitFor();
      assert.equal(await p.page.getByText('Live transcript', { exact: true }).count(), 0);
      await d.page.getByLabel('Internal notes').fill('Manual entry');
      await d.click('Create draft');
      const review = d.page.getByLabel('Review draft', { exact: true });
      assert.match(await review.inputValue(), /selected speech/);
      assert.equal(await d.page.getByLabel('Internal notes').inputValue(), 'Manual entry');
      await review.fill('Reviewed test excerpt');
      await d.click('Add to internal notes');
      await d.page.getByText(/Added to internal notes/).waitFor();
      assert.equal(
        await d.page.getByLabel('Internal notes').inputValue(),
        'Manual entry\n\nReviewed test excerpt',
      );
      console.log('Two labelled microphones and clinician-only draft review verified.');
    }
    await p.click('Mute');
    await d.page.locator('.media-name').filter({ hasText: 'Muted' }).waitFor();
    await p.click('Unmute');
    await d.page
      .locator('.media-name')
      .filter({ hasText: 'Muted' })
      .waitFor({ state: 'hidden' });
    await d.click('Stop camera');
    await p.page.getByText('Camera off', { exact: true }).waitFor();
    await d.click('Start camera');
    await p.page.locator('video[aria-label="Remote camera"]').waitFor();
    await p.click('Leave video');
    await p.page.waitForFunction(() => window.disconnected());
    await p.click('Check devices');
    await p.click('Join video');
    await verifyMedia();
    await p.click('Withdraw consent');
    await d.page.getByText(/The patient withdrew consent/).waitFor();
    assert.equal(await d.page.getByText('Live transcript', { exact: true }).count(), 0);
    await verifyMedia();
    console.log('Consent survived rejoining. Withdrawal left both media streams active.');
    await d.click('End video');
    await d.click('End for everyone');
    await p.page.getByText(/Video ended/).waitFor();
    for (const { page } of peers) {
      await page.waitForFunction(
        () => !document.querySelector('.visit-video') && window.disconnected(),
      );
    }
    await p.call(path + 'join', arrival, 409);
    await d.call(path + 'renew', arrival, 409);
    const [state] = await db.query(
      'SELECT status,video_closed_at FROM appointments WHERE id=$1',
      [visit.id],
    );
    assert.equal(state.status, 'in_progress');
    assert(state.video_closed_at);
    assert.equal((await db.query('SELECT * FROM invoices')).length, 0);
    console.log(
      'Mute, camera, leave, rejoin and video end verified. Consultation still open, no invoice.',
    );
  } finally {
    await cleanup();
  }
}
