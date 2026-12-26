// scripts/verify_production.mjs
// Verification suite for DMH WhatsApp-Outlook Command Center

process.env.PORT = '3099';
process.env.AUTH_SECRET = 'dmh_test_secret_for_verification_2026';

import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function runTests() {
  console.log('🚀 Starting DMH Command Center Verification Suite...');
  
  // Start server on port 3099
  const serverProc = spawn('node', ['server/server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: '3099' },
    stdio: 'pipe'
  });

  serverProc.stdout.on('data', (data) => {
    // console.log(`[SERVER]: ${data}`);
  });

  serverProc.stderr.on('data', (data) => {
    // console.error(`[SERVER ERR]: ${data}`);
  });

  // Wait for server to boot
  let ready = false;
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch('http://localhost:3099/api/health');
      if (res.ok) {
        ready = true;
        break;
      }
    } catch (e) {
      await sleep(300);
    }
  }

  if (!ready) {
    console.error('❌ Server failed to start on port 3099 in time');
    serverProc.kill();
    process.exit(1);
  }

  console.log('✅ Server running and healthy on port 3099\n');

  let passed = 0;
  let failed = 0;

  function assert(condition, name) {
    if (condition) {
      console.log(`  ✅ PASS: ${name}`);
      passed++;
    } else {
      console.error(`  ❌ FAIL: ${name}`);
      failed++;
    }
  }

  try {
    // 1. Unauthenticated /api/bootstrap -> must be 401
    console.log('🔒 Test Suite 1: Unauthenticated Guarding');
    const resNoAuth = await fetch('http://localhost:3099/api/bootstrap');
    assert(resNoAuth.status === 401, 'Unauthenticated /api/bootstrap returns 401');

    // 2. Unauthenticated Admin endpoint -> must be 401
    const resAdminNoAuth = await fetch('http://localhost:3099/api/automation/status');
    assert(resAdminNoAuth.status === 401, 'Unauthenticated /api/automation/status returns 401');

    // 3. Unauthenticated Clinical Media -> must be 401
    const resMediaNoAuth = await fetch('http://localhost:3099/api/media/view/fake_ecg.jpg');
    assert(resMediaNoAuth.status === 401, 'Unauthenticated /api/media/view returns 401');

    // 4. Invalid Login
    console.log('\n🔑 Test Suite 2: Authentication Handshake');
    const resBadLogin = await fetch('http://localhost:3099/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ employeeId: 'PREVIEW-ADMIN', password: 'WrongPassword' })
    });
    assert(resBadLogin.status === 401, 'Invalid password rejected with 401');

    // 5. Staff Login
    const resStaffLogin = await fetch('http://localhost:3099/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ employeeId: 'PREVIEW-STAFF', password: 'Staff@DMH2026!' })
    });
    const staffData = await resStaffLogin.json();
    assert(resStaffLogin.status === 200 && staffData.token && staffData.user.role === 'staff', 'Staff Login succeeds with role: staff');
    const staffToken = staffData.token;

    // 6. Admin Login
    const resAdminLogin = await fetch('http://localhost:3099/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ employeeId: 'PREVIEW-ADMIN', password: 'Admin@DMH2026!' })
    });
    const adminData = await resAdminLogin.json();
    assert(resAdminLogin.status === 200 && adminData.token && adminData.user.role === 'admin', 'Admin Login succeeds with role: admin');
    const adminToken = adminData.token;

    // 7. Token validation /api/auth/me
    console.log('\n🛡️ Test Suite 3: Session & Token Verification');
    const resMe = await fetch('http://localhost:3099/api/auth/me', {
      headers: { 'Authorization': `Bearer ${staffToken}` }
    });
    const meData = await resMe.json();
    assert(resMe.status === 200 && meData.user.email === 'staff@dmhospital.org', '/api/auth/me validates Bearer token properly');

    // 8. Role-Based Access Control (RBAC) - Staff access
    console.log('\n👥 Test Suite 4: Role-Based Access Control (RBAC)');
    // Staff accessing /api/bootstrap -> 200 OK
    const resStaffBootstrap = await fetch('http://localhost:3099/api/bootstrap', {
      headers: { 'Authorization': `Bearer ${staffToken}` }
    });
    assert(resStaffBootstrap.status === 200, 'Staff can access patient CRM /api/bootstrap');

    // Staff accessing Admin Automation Status -> 403 Forbidden
    const resStaffAuto = await fetch('http://localhost:3099/api/automation/status', {
      headers: { 'Authorization': `Bearer ${staffToken}` }
    });
    assert(resStaffAuto.status === 403, 'Staff is FORBIDDEN (403) from /api/automation/status');

    // Staff accessing Admin System Config -> 403 Forbidden
    const resStaffConfig = await fetch('http://localhost:3099/api/config/integrations', {
      headers: { 'Authorization': `Bearer ${staffToken}` }
    });
    assert(resStaffConfig.status === 403, 'Staff is FORBIDDEN (403) from /api/config/integrations');

    // Staff accessing Admin Database Export -> 403 Forbidden
    const resStaffDb = await fetch('http://localhost:3099/api/database/status', {
      headers: { 'Authorization': `Bearer ${staffToken}` }
    });
    assert(resStaffDb.status === 403, 'Staff is FORBIDDEN (403) from /api/database/status');

    // 9. Role-Based Access Control (RBAC) - Admin access
    const resAdminAuto = await fetch('http://localhost:3099/api/automation/status', {
      headers: { 'Authorization': `Bearer ${adminToken}` }
    });
    assert(resAdminAuto.status === 200, 'Admin is GRANTED (200) to /api/automation/status');

    const resAdminConfig = await fetch('http://localhost:3099/api/config/integrations', {
      headers: { 'Authorization': `Bearer ${adminToken}` }
    });
    assert(resAdminConfig.status === 200, 'Admin is GRANTED (200) to /api/config/integrations');

    const resAdminDb = await fetch('http://localhost:3099/api/database/status', {
      headers: { 'Authorization': `Bearer ${adminToken}` }
    });
    assert(resAdminDb.status === 200, 'Admin is GRANTED (200) to /api/database/status');

    // 10. Webhook security check
    console.log('\n📡 Test Suite 5: Webhook Security Hardening');
    // WhatsApp GET verification with wrong token
    const resBadWaVerify = await fetch('http://localhost:3099/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=FAKE_TOKEN&hub.challenge=12345');
    assert(resBadWaVerify.status === 403, 'WhatsApp Webhook rejects invalid verify_token with 403');

    // WhatsApp POST with unsigned payload
    const resUnsignedWa = await fetch('http://localhost:3099/api/webhooks/whatsapp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entry: [] })
    });
    assert(resUnsignedWa.status === 200 || resUnsignedWa.status === 403, 'WhatsApp Webhook POST handles payload safely');

    // 11. Clinical Media Token Security
    console.log('\n🩺 Test Suite 6: Clinical Media PHI Protection & Signed Links');
    const { authService } = await import('../server/services/authService.js');
    const validMediaToken = authService.generateMediaToken('ecg_lead_ii.png');

    // Access media with signed token
    const resSignedMedia = await fetch(`http://localhost:3099/api/media/view/ecg_lead_ii.png?token=${validMediaToken}`);
    assert(resSignedMedia.status === 200, 'Clinical Media view succeeds with valid signed temporary token');

    // Access wrong file with same signed token (mismatch attempt)
    const resTamperedMedia = await fetch(`http://localhost:3099/api/media/view/other_patient_report.pdf?token=${validMediaToken}`);
    assert(resTamperedMedia.status === 401, 'Clinical Media rejects file-mismatch or tampered token with 401');

    // Access media with Staff Bearer session
    const resStaffMedia = await fetch(`http://localhost:3099/api/media/view/ecg_lead_ii.png`, {
      headers: { 'Authorization': `Bearer ${staffToken}` }
    });
    assert(resStaffMedia.status === 200, 'Clinical Media view succeeds for authenticated Staff member');

    console.log(`\n========================================`);
    console.log(`VERIFICATION SUMMARY: ${passed} PASSED, ${failed} FAILED`);
    console.log(`========================================\n`);

  } finally {
    serverProc.kill();
    process.exit(failed > 0 ? 1 : 0);
  }
}

runTests().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
