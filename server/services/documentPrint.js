import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const imageFile = new URL('../../.dmh-deploy/document-print.image', import.meta.url);
let converting = false;

export async function convertDocumentToPdf(source, extension, consume) {
  if (converting) return { status: 503, error: 'Another document is being prepared. Please try again.' };
  converting = true;
  let work;
  let container;
  try {
    work = await fs.mkdtemp(path.join(os.tmpdir(), 'dmh-print-'));
    const input = 'attachment' + extension;
    const output = path.join(work, 'attachment.pdf');
    await fs.copyFile(source, path.join(work, input));
    const profile = path.join(work, 'profile', 'user');
    await fs.mkdir(profile, { recursive: true });
    await fs.writeFile(path.join(profile, 'registrymodifications.xcu'),
      '<?xml version="1.0"?><oor:items xmlns:oor="http://openoffice.org/2001/registry">' +
      '<item oor:path="/org.openoffice.Office.Common/Security/Scripting">' +
      '<prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item></oor:items>');

    const options = { timeout: 30000, maxBuffer: 128 * 1024 };
    if (process.platform === 'linux') {
      const image = (process.env.DMH_DOCUMENT_PRINT_IMAGE || await fs.readFile(imageFile, 'utf8')).trim();
      if (!/^sha256:[a-f0-9]{64}$/.test(image)) {
        return { status: 503, error: 'The server document converter is not configured.' };
      }
      container = 'dmh-print-' + randomUUID();
      // Each conversion sees one attachment and a disposable profile. It has no network.
      await run('docker', [
        'run', '--name', container, '--rm', '--pull=never', '--network=none', '--read-only',
        '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=80',
        '--memory=512m', '--cpus=1', '--tmpfs', '/tmp:rw,noexec,nosuid,size=128m',
        '--user', process.getuid() + ':' + process.getgid(), '--env', 'HOME=/work',
        '--mount', 'type=bind,source=' + work + ',target=/work',
        '--workdir', '/work', image, '/usr/bin/soffice', '-env:UserInstallation=file:///work/profile',
        '--headless', '--norestore', '--convert-to', 'pdf', '--outdir', '/work', '/work/' + input
      ], options);
    } else {
      const profileUrl = pathToFileURL(path.join(work, 'profile')).href;
      await run('soffice', [
        '-env:UserInstallation=' + profileUrl, '--headless', '--norestore',
        '--convert-to', 'pdf', '--outdir', work, path.join(work, input)
      ], options);
    }
    const pdf = await fs.stat(output);
    if (!pdf.size || pdf.size > 100 * 1024 * 1024) {
      return { status: 422, error: 'The document could not be converted to a printable PDF.' };
    }
    await consume(output);
    return null;
  } catch (error) {
    console.warn('Document print preparation failed', { code: error.code || 'CONVERSION_FAILED' });
    return error.code === 'ENOENT'
      ? { status: 503, error: 'Document printing requires the server document converter.' }
      : { status: 422, error: 'Could not prepare this document for printing. You can still download it.' };
  } finally {
    if (container) {
      // A timed-out Docker client can leave the conversion running.
      await run('docker', ['rm', '-f', container], { timeout: 5000 }).catch(() => {});
    }
    if (work) await fs.rm(work, { recursive: true, force: true }).catch(() => {});
    converting = false;
  }
}
