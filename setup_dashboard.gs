/**
 * ============================================================
 * WhatsApp–Outlook Bridge — Production Dashboard Setup Script
 * ============================================================
 * HOW TO USE:
 * 1. Open your Google Spreadsheet: Whatsapp_email_dmh_demo
 * 2. Click Extensions → Apps Script
 * 3. Replace all code in Code.gs with this script and click Save (Ctrl + S)
 * 4. Refresh your Google Spreadsheet browser tab
 * 5. A custom menu "📱 WhatsApp Bridge" will appear in the top menu bar!
 * 6. Click "📱 WhatsApp Bridge" → "🚀 Setup / Reset Dashboard"
 * 7. Grant Google authorization when prompted (first time only)
 * 8. Wait ~45 seconds for all 6 tabs to be built with full layout
 * ============================================================
 */

// ── Top Menu Bar for Google Sheets ──────────────────────────────────────────
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('📱 WhatsApp Bridge')
    .addItem('🚀 Setup / Reset Dashboard', 'setupProductionDashboard')
    .addItem('📊 Add Analytics Charts', 'addChartsToAnalytics')
    .addItem('🚨 Check Overdue Status Now', 'autoUpdateOverdueStatus')
    .addItem('⏰ Enable Auto-Overdue Trigger (Every 15m)', 'createOverdueTrigger')
    .addToUi();
}

function setupProductionDashboard() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  
  Logger.log('🚀 Starting Production Dashboard Setup...');

  // ── Step 1: Create / Reset all tabs in correct order ──────────────────────
  const tabOrder = [
    '🏠 DASHBOARD',
    '💬 CONVERSATIONS',
    '📝 MESSAGE LOG',
    '📎 MEDIA LOG',
    '📈 ANALYTICS',
    '⚙️ CONFIG'
  ];

  // Safety buffer: Reuse existing temp sheet or create one
  // (Prevents "sheet already exists" and "cannot remove all sheets" errors)
  let tempSheet = ss.getSheetByName('__temp_setup_init__');
  if (!tempSheet) {
    tempSheet = ss.insertSheet('__temp_setup_init__');
  }

  // Remove any existing tabs with these names (fresh start)
  tabOrder.forEach(name => {
    const existing = ss.getSheetByName(name);
    if (existing) ss.deleteSheet(existing);
  });

  // ── Step 2: Build each tab ────────────────────────────────────────────────
  setupConfigTab(ss);
  setupConversationsTab(ss);
  setupMessageLogTab(ss);
  setupMediaLogTab(ss);
  setupAnalyticsTab(ss);
  setupDashboardTab(ss);

  // ── Step 3: Reorder tabs ──────────────────────────────────────────────────
  tabOrder.forEach((name, index) => {
    const sheet = ss.getSheetByName(name);
    if (sheet) {
      ss.setActiveSheet(sheet);
      ss.moveActiveSheet(index + 1);
    }
  });

  // Remove the temporary buffer sheet
  if (tempSheet) ss.deleteSheet(tempSheet);

  // ── Step 4: Activate Dashboard ────────────────────────────────────────────
  ss.setActiveSheet(ss.getSheetByName('🏠 DASHBOARD'));

  Logger.log('✅ Production Dashboard Setup Complete!');
  SpreadsheetApp.getUi().alert(
    '✅ Setup Complete!',
    'All 6 tabs have been successfully initialized with full production layout:\n\n' +
    '🏠 DASHBOARD — Live KPI summary & dedicated Media/Conversation metrics\n' +
    '💬 CONVERSATIONS — CRM-style thread tracking\n' +
    '📝 MESSAGE LOG — Complete audit trail (Text & Media)\n' +
    '📎 MEDIA LOG — Dedicated log for Photos, Docs, Audio, Videos\n' +
    '📈 ANALYTICS — Hourly/daily trends & media breakdown\n' +
    '⚙️ CONFIG — SLA & business rules\n\n' +
    'Next: Click "⏰ Enable Auto-Overdue Trigger" from the menu to automate SLA alerts.',
    SpreadsheetApp.getUi().ButtonSet.OK
  );
}

// ════════════════════════════════════════════════════════════════
// TAB 1: ⚙️ CONFIG
// ════════════════════════════════════════════════════════════════
function setupConfigTab(ss) {
  const sh = ss.insertSheet('⚙️ CONFIG');
  sh.setTabColor('#6c757d');

  const configData = [
    ['⚙️ CONFIGURATION SETTINGS', '', ''],
    ['', '', ''],
    ['📋 SLA & RESPONSE SETTINGS', '', ''],
    ['Setting', 'Value', 'Description'],
    ['SLA_RESPONSE_MINUTES', 60, 'Minutes before conversation turns 🔴 Overdue'],
    ['AUTO_RESOLVE_HOURS', 24, 'Hours of inactivity to auto-mark as Resolved'],
    ['BUSINESS_HOURS_START', 9, 'Business hours start (24h format)'],
    ['BUSINESS_HOURS_END', 20, 'Business hours end (24h format)'],
    ['WORKING_DAYS', 'Mon,Tue,Wed,Thu,Fri,Sat', 'Working days (comma-separated)'],
    ['TIMEZONE', 'Asia/Kolkata', 'Timezone for calculations'],
    ['', '', ''],
    ['📞 STAFF MEMBER REGISTRY', '', ''],
    ['Outlook Email', 'Staff Name', 'Role'],
    ['seconddemodmh@outlook.com', 'Dr. Staff', 'Doctor'],
    ['', '', ''],
    ['', '', ''],
    ['', '', ''],
    ['', '', ''],
    ['', '', ''],
    ['🚫 EXCLUDED NUMBERS', '', ''],
    ['Phone Number', 'Reason', ''],
    ['', 'Test number', ''],
    ['', '', ''],
    ['🔑 PRIORITY KEYWORDS', '', ''],
    ['Keyword', 'Priority Level', ''],
    ['urgent', '🔴 High', ''],
    ['emergency', '🔴 High', ''],
    ['pain', '🔴 High', ''],
    ['appointment', '🟡 Medium', ''],
    ['report', '🟡 Medium', ''],
    ['billing', '🟡 Medium', ''],
  ];

  sh.getRange(1, 1, configData.length, 3).setValues(configData);

  sh.getRange('A1').setFontSize(16).setFontWeight('bold').setFontColor('#ffffff').setBackground('#1a1a2e');
  sh.getRange('A3').setFontSize(13).setFontWeight('bold').setFontColor('#ffffff').setBackground('#16213e');
  sh.getRange('A4:C4').setFontWeight('bold').setBackground('#0f3460').setFontColor('#ffffff');
  sh.getRange('A12').setFontSize(13).setFontWeight('bold').setFontColor('#ffffff').setBackground('#16213e');
  sh.getRange('A13:C13').setFontWeight('bold').setBackground('#0f3460').setFontColor('#ffffff');

  sh.setColumnWidth(1, 280);
  sh.setColumnWidth(2, 200);
  sh.setColumnWidth(3, 320);
  sh.setFrozenRows(1);
}

// ════════════════════════════════════════════════════════════════
// TAB 2: 💬 CONVERSATIONS
// ════════════════════════════════════════════════════════════════
function setupConversationsTab(ss) {
  const sh = ss.insertSheet('💬 CONVERSATIONS');
  sh.setTabColor('#25D366');

  const headers = [
    'Phone', 'Name', 'Status', 'Priority', 'Assigned To',
    'First Contact', 'Last Inbound', 'Last Outbound',
    'Response Time (min)', 'Total Messages', 'Unread Count',
    'Media Count', 'Outlook Thread ID', 'Outlook Message ID',
    'Tags', 'Notes', 'Last Updated'
  ];

  sh.getRange(1, 1, 1, headers.length).setValues([headers])
    .setBackground('#075E54')
    .setFontColor('#ffffff')
    .setFontWeight('bold')
    .setFontSize(11)
    .setHorizontalAlignment('center')
    .setVerticalAlignment('middle')
    .setWrap(true);

  sh.setRowHeight(1, 45);

  const colWidths = [160, 150, 130, 110, 140, 160, 160, 160, 140, 120, 110, 110, 320, 320, 160, 200, 160];
  colWidths.forEach((w, i) => sh.setColumnWidth(i + 1, w));

  sh.setFrozenRows(1);

  // Status dropdown
  const statusRule = SpreadsheetApp.newDataValidation()
    .requireValueInList(['🟢 Active', '🟡 Pending', '🔴 Overdue', '✅ Resolved', '⏸️ On Hold'], true)
    .setAllowInvalid(false).build();
  sh.getRange('C2:C1000').setDataValidation(statusRule);

  // Priority dropdown
  const priorityRule = SpreadsheetApp.newDataValidation()
    .requireValueInList(['🔴 High', '🟡 Medium', '🟢 Normal'], true)
    .setAllowInvalid(false).build();
  sh.getRange('D2:D1000').setDataValidation(priorityRule);

  // Formula columns — applied down rows 2 to 1000 so new conversations auto-calculate
  sh.getRange('J2:J1000').setFormula('=IF(A2="","",COUNTIF(\'📝 MESSAGE LOG\'!G:G,A2))');
  sh.getRange('L2:L1000').setFormula('=IF(A2="","",COUNTIF(\'📎 MEDIA LOG\'!D:D,A2))');

  // Conditional formatting for status
  const range = sh.getRange('A2:Q1000');
  const rules = [
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$C2="🔴 Overdue"')
      .setBackground('#FFCDD2').setFontColor('#B71C1C').setRanges([range]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$C2="🟡 Pending"')
      .setBackground('#FFF9C4').setFontColor('#F57F17').setRanges([range]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$C2="✅ Resolved"')
      .setBackground('#F5F5F5').setFontColor('#9E9E9E').setRanges([range]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$C2="🟢 Active"')
      .setBackground('#E8F5E9').setFontColor('#1B5E20').setRanges([range]).build(),
  ];
  sh.setConditionalFormatRules(rules);
}

// ════════════════════════════════════════════════════════════════
// TAB 3: 📝 MESSAGE LOG
// ════════════════════════════════════════════════════════════════
function setupMessageLogTab(ss) {
  const sh = ss.insertSheet('📝 MESSAGE LOG');
  sh.setTabColor('#1565C0');

  const headers = [
    '#', 'Timestamp', 'Date', 'Time', 'Hour', 'Day of Week',
    'Phone', 'Name', 'Direction', 'Message Text',
    'Media Type', 'Media Filename', 'Handled By',
    'Response Time (min)', 'Outlook Message ID', 'Conversation ID',
    'Delivery Status', 'Error', 'Week No.', 'Month'
  ];

  sh.getRange(1, 1, 1, headers.length).setValues([headers])
    .setBackground('#1565C0')
    .setFontColor('#ffffff')
    .setFontWeight('bold')
    .setFontSize(11)
    .setHorizontalAlignment('center')
    .setVerticalAlignment('middle')
    .setWrap(true);

  sh.setRowHeight(1, 45);

  const colWidths = [50, 170, 100, 80, 60, 100, 155, 140, 110, 300, 90, 160, 130, 130, 320, 320, 110, 180, 80, 100];
  colWidths.forEach((w, i) => sh.setColumnWidth(i + 1, w));

  sh.setFrozenRows(1);
  sh.setFrozenColumns(2);

  // Direction conditional formatting
  const rules = [
    SpreadsheetApp.newConditionalFormatRule().whenTextContains('📥 Inbound')
      .setBackground('#E3F2FD').setFontColor('#0D47A1').setRanges([sh.getRange('I2:I5000')]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenTextContains('📤 Outbound')
      .setBackground('#E8F5E9').setFontColor('#1B5E20').setRanges([sh.getRange('I2:I5000')]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenTextContains('failed')
      .setBackground('#FFCDD2').setFontColor('#B71C1C').setRanges([sh.getRange('Q2:Q5000')]).build(),
  ];
  sh.setConditionalFormatRules(rules);

  // Formula columns — applied down rows 2 to 5000 for auto-calculation
  sh.getRange('S2:S5000').setFormula('=IF(B2="","",WEEKNUM(B2))');
  sh.getRange('T2:T5000').setFormula('=IF(B2="","",TEXT(B2,"MMM YYYY"))');
}

// ════════════════════════════════════════════════════════════════
// TAB 4: 📎 MEDIA LOG
// ════════════════════════════════════════════════════════════════
function setupMediaLogTab(ss) {
  const sh = ss.insertSheet('📎 MEDIA LOG');
  sh.setTabColor('#7B1FA2');

  const headers = [
    '#', 'Timestamp', 'Date', 'Phone', 'Name', 'Direction',
    'Media Type', 'Filename', 'MIME Type', 'Caption',
    'WhatsApp Media ID', 'Outlook Message ID', 'Size (est.)'
  ];

  sh.getRange(1, 1, 1, headers.length).setValues([headers])
    .setBackground('#4A148C').setFontColor('#ffffff')
    .setFontWeight('bold').setFontSize(11)
    .setHorizontalAlignment('center').setVerticalAlignment('middle').setWrap(true);

  sh.setRowHeight(1, 45);
  sh.setFrozenRows(1);

  const colWidths = [50, 170, 100, 160, 140, 110, 100, 200, 160, 250, 280, 320, 110];
  colWidths.forEach((w, i) => sh.setColumnWidth(i + 1, w));

  const rules = [
    SpreadsheetApp.newConditionalFormatRule().whenTextContains('image')
      .setBackground('#E1F5FE').setFontColor('#01579B').setRanges([sh.getRange('G2:G2000')]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenTextContains('video')
      .setBackground('#FCE4EC').setFontColor('#880E4F').setRanges([sh.getRange('G2:G2000')]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenTextContains('document')
      .setBackground('#FFF3E0').setFontColor('#E65100').setRanges([sh.getRange('G2:G2000')]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenTextContains('audio')
      .setBackground('#E8EAF6').setFontColor('#1A237E').setRanges([sh.getRange('G2:G2000')]).build(),
  ];
  sh.setConditionalFormatRules(rules);
}

// ════════════════════════════════════════════════════════════════
// TAB 5: 📈 ANALYTICS
// ════════════════════════════════════════════════════════════════
function setupAnalyticsTab(ss) {
  const sh = ss.insertSheet('📈 ANALYTICS');
  sh.setTabColor('#E65100');

  // Section headers
  const sections = [
    [1,  '📊 DAILY MESSAGE VOLUME (Last 30 Days)'],
    [35, '🕐 HOURLY DISTRIBUTION (Messages by Hour of Day)'],
    [61, '📅 DAY OF WEEK PATTERN'],
    [70, '⏱️ RESPONSE TIME BUCKETS'],
    [77, '📎 MEDIA TYPE BREAKDOWN'],
    [83, '👥 TOP 10 MOST ACTIVE CONTACTS'],
    [95, '📆 MONTHLY TREND'],
  ];

  sections.forEach(([row, title]) => {
    sh.getRange(row, 1).setValue(title)
      .setFontSize(13).setFontWeight('bold').setFontColor('#ffffff').setBackground('#BF360C');
  });

  // Daily Volume
  sh.getRange(2, 1, 1, 4).setValues([['Date', 'Inbound', 'Outbound', 'Total']])
    .setFontWeight('bold').setBackground('#E64A19').setFontColor('#ffffff');
  for (let i = 0; i < 30; i++) {
    const row = i + 3;
    sh.getRange(row, 1).setFormula(`=TODAY()-${29 - i}`).setNumberFormat('DD MMM YYYY');
    sh.getRange(row, 2).setFormula(`=COUNTIFS('📝 MESSAGE LOG'!C:C,A${row},'📝 MESSAGE LOG'!I:I,"📥 Inbound")`);
    sh.getRange(row, 3).setFormula(`=COUNTIFS('📝 MESSAGE LOG'!C:C,A${row},'📝 MESSAGE LOG'!I:I,"📤 Outbound")`);
    sh.getRange(row, 4).setFormula(`=B${row}+C${row}`);
  }

  // Hourly Distribution
  sh.getRange(36, 1, 1, 4).setValues([['Hour', 'Inbound', 'Outbound', 'Total']])
    .setFontWeight('bold').setBackground('#E64A19').setFontColor('#ffffff');
  for (let h = 0; h < 24; h++) {
    const row = h + 37;
    sh.getRange(row, 1).setValue(h.toString().padStart(2,'0') + ':00');
    sh.getRange(row, 2).setFormula(`=COUNTIFS('📝 MESSAGE LOG'!E:E,${h},'📝 MESSAGE LOG'!I:I,"📥 Inbound")`);
    sh.getRange(row, 3).setFormula(`=COUNTIFS('📝 MESSAGE LOG'!E:E,${h},'📝 MESSAGE LOG'!I:I,"📤 Outbound")`);
    sh.getRange(row, 4).setFormula(`=B${row}+C${row}`);
  }

  // Day of Week
  sh.getRange(62, 1, 1, 4).setValues([['Day', 'Inbound', 'Outbound', 'Total']])
    .setFontWeight('bold').setBackground('#E64A19').setFontColor('#ffffff');
  ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].forEach((day, i) => {
    const row = 63 + i;
    sh.getRange(row, 1).setValue(day);
    sh.getRange(row, 2).setFormula(`=COUNTIFS('📝 MESSAGE LOG'!F:F,"${day}",'📝 MESSAGE LOG'!I:I,"📥 Inbound")`);
    sh.getRange(row, 3).setFormula(`=COUNTIFS('📝 MESSAGE LOG'!F:F,"${day}",'📝 MESSAGE LOG'!I:I,"📤 Outbound")`);
    sh.getRange(row, 4).setFormula(`=B${row}+C${row}`);
  });

  // Response Time Buckets
  sh.getRange(71, 1, 1, 2).setValues([['Response Bucket', 'Count']])
    .setFontWeight('bold').setBackground('#E64A19').setFontColor('#ffffff');
  [
    ['< 5 min',    "=COUNTIFS('📝 MESSAGE LOG'!I:I,\"📤 Outbound\",'📝 MESSAGE LOG'!N:N,\"<5\",'📝 MESSAGE LOG'!N:N,\"<\>\")"],
    ['5–15 min',   "=COUNTIFS('📝 MESSAGE LOG'!I:I,\"📤 Outbound\",'📝 MESSAGE LOG'!N:N,\">=5\",'📝 MESSAGE LOG'!N:N,\"<15\")"],
    ['15–30 min',  "=COUNTIFS('📝 MESSAGE LOG'!I:I,\"📤 Outbound\",'📝 MESSAGE LOG'!N:N,\">=15\",'📝 MESSAGE LOG'!N:N,\"<30\")"],
    ['30–60 min',  "=COUNTIFS('📝 MESSAGE LOG'!I:I,\"📤 Outbound\",'📝 MESSAGE LOG'!N:N,\">=30\",'📝 MESSAGE LOG'!N:N,\"<60\")"],
    ['> 60 min',   "=COUNTIFS('📝 MESSAGE LOG'!I:I,\"📤 Outbound\",'📝 MESSAGE LOG'!N:N,\">=60\")"],
  ].forEach(([label, formula], i) => {
    sh.getRange(72 + i, 1).setValue(label);
    sh.getRange(72 + i, 2).setFormula(formula);
  });

  // Media Breakdown
  sh.getRange(78, 1, 1, 2).setValues([['Media Type', 'Count']])
    .setFontWeight('bold').setBackground('#E64A19').setFontColor('#ffffff');
  ['image','video','document','audio'].forEach((type, i) => {
    sh.getRange(79 + i, 1).setValue(type);
    sh.getRange(79 + i, 2).setFormula(`=COUNTIF('📎 MEDIA LOG'!G:G,"${type}")`);
  });

  // Top 10 Contacts
  sh.getRange(84, 1, 1, 3).setValues([['Phone', 'Name', 'Messages']])
    .setFontWeight('bold').setBackground('#E64A19').setFontColor('#ffffff');
  sh.getRange(85, 1).setFormula(
    "=IFERROR(QUERY({'📝 MESSAGE LOG'!G2:G5000,'📝 MESSAGE LOG'!H2:H5000},\"SELECT Col1, Col2, COUNT(Col1) WHERE Col1 <> '' GROUP BY Col1, Col2 ORDER BY COUNT(Col1) DESC LIMIT 10\",0),\"\")"
  );

  // Monthly Trend (Pivot by Direction for Inbound vs Outbound breakdown)
  sh.getRange(96, 1, 1, 3).setValues([['Month', 'Inbound', 'Outbound']])
    .setFontWeight('bold').setBackground('#E64A19').setFontColor('#ffffff');
  sh.getRange(97, 1).setFormula(
    "=IFERROR(QUERY({'📝 MESSAGE LOG'!T2:T5000,'📝 MESSAGE LOG'!I2:I5000},\"SELECT Col1, COUNT(Col1) WHERE Col1 <> '' GROUP BY Col1 PIVOT Col2\",0),\"\")"
  );

  sh.setColumnWidth(1, 160);
  sh.setColumnWidth(2, 120);
  sh.setColumnWidth(3, 120);
  sh.setColumnWidth(4, 120);
}

// ════════════════════════════════════════════════════════════════
// TAB 6: 🏠 DASHBOARD (WITH DEDICATED MEDIA & CONVERSATION COUNTS)
// ════════════════════════════════════════════════════════════════
function setupDashboardTab(ss) {
  const sh = ss.insertSheet('🏠 DASHBOARD');
  sh.setTabColor('#FF6D00');

  // Title
  sh.getRange('A1:P1').merge()
    .setValue('📱 WhatsApp–Outlook Bridge  |  Executive Operations Dashboard')
    .setFontSize(20).setFontWeight('bold').setFontColor('#ffffff')
    .setBackground('#075E54').setHorizontalAlignment('center').setVerticalAlignment('middle');
  sh.setRowHeight(1, 60);

  // Subtitle
  sh.getRange('A2:P2').merge()
    .setFormula('="⏰ Auto-refreshes on open  |  Last seen: "&TEXT(NOW(),"DD MMM YYYY, HH:MM AM/PM")')
    .setFontSize(10).setFontColor('#5F6368').setBackground('#F8F9FA').setHorizontalAlignment('center');
  sh.setRowHeight(2, 28);

  // KPI Card helper function
  function kpiCard(sh, labelRange, valueRange, label, formula, labelBg, valueBg, color) {
    sh.getRange(labelRange).merge().setValue(label)
      .setFontSize(11).setFontWeight('bold').setFontColor(color)
      .setBackground(labelBg).setHorizontalAlignment('center').setVerticalAlignment('middle').setWrap(true);
    sh.getRange(valueRange).merge().setFormula(formula)
      .setFontSize(32).setFontWeight('bold').setFontColor(color)
      .setBackground(valueBg).setHorizontalAlignment('center').setVerticalAlignment('middle');
  }

  // ── ROW 3: SECTION 1: TODAY'S LIVE ACTIVITY ───────────────────
  sh.getRange('A3:P3').merge().setValue('  ⚡  TODAY\'S LIVE ACTIVITY')
    .setFontSize(12).setFontWeight('bold').setFontColor('#ffffff')
    .setBackground('#128C7E').setHorizontalAlignment('left').setVerticalAlignment('middle');
  sh.setRowHeight(3, 36);

  sh.setRowHeight(4, 48);
  sh.setRowHeight(5, 75);
  kpiCard(sh, 'B4:D4', 'B5:D5', '📥\nReceived Today',
    "=COUNTIFS('📝 MESSAGE LOG'!C:C,TODAY(),'📝 MESSAGE LOG'!I:I,\"📥 Inbound\")",
    '#E8F5E9', '#C8E6C9', '#1B5E20');
  kpiCard(sh, 'F4:H4', 'F5:H5', '📤\nReplied Today',
    "=COUNTIFS('📝 MESSAGE LOG'!C:C,TODAY(),'📝 MESSAGE LOG'!I:I,\"📤 Outbound\")",
    '#E3F2FD', '#BBDEFB', '#0D47A1');
  kpiCard(sh, 'J4:L4', 'J5:L5', '🔴\nOverdue SLA Now',
    "=COUNTIF('💬 CONVERSATIONS'!C:C,\"🔴 Overdue\")",
    '#FFCDD2', '#EF9A9A', '#B71C1C');
  kpiCard(sh, 'N4:P4', 'N5:P5', '⏱️\nAvg Reply Time (min)',
    "=IFERROR(ROUND(AVERAGEIFS('📝 MESSAGE LOG'!N:N,'📝 MESSAGE LOG'!I:I,\"📤 Outbound\",'📝 MESSAGE LOG'!C:C,TODAY()),1),\"—\")",
    '#FFF3E0', '#FFE0B2', '#E65100');

  sh.setRowHeight(6, 14);

  // ── ROW 7: SECTION 2: CONVERSATION PIPELINE & AUDIT ───────────
  sh.getRange('A7:P7').merge().setValue('  💬  CONVERSATION PIPELINE & THREAD STATUS')
    .setFontSize(12).setFontWeight('bold').setFontColor('#ffffff')
    .setBackground('#37474F').setHorizontalAlignment('left').setVerticalAlignment('middle');
  sh.setRowHeight(7, 36);

  sh.setRowHeight(8, 48);
  sh.setRowHeight(9, 75);
  kpiCard(sh, 'B8:D8', 'B9:D9', '👥\nTotal Unique Contacts',
    "=IFERROR(COUNTA('💬 CONVERSATIONS'!A2:A),0)",
    '#ECEFF1', '#CFD8DC', '#263238');
  kpiCard(sh, 'F8:H8', 'F9:H9', '🟢\nActive Conversations',
    "=COUNTIF('💬 CONVERSATIONS'!C:C,\"🟢 Active\")",
    '#E8F5E9', '#C8E6C9', '#1B5E20');
  kpiCard(sh, 'J8:L8', 'J9:L9', '🟡\nPending Customer Reply',
    "=COUNTIF('💬 CONVERSATIONS'!C:C,\"🟡 Pending\")",
    '#FFF9C4', '#FFF59D', '#F57F17');
  kpiCard(sh, 'N8:P8', 'N9:P9', '✅\nResolved All-Time',
    "=COUNTIF('💬 CONVERSATIONS'!C:C,\"✅ Resolved\")",
    '#F5F5F5', '#EEEEEE', '#616161');

  sh.setRowHeight(10, 14);

  // ── ROW 11: SECTION 3: DEDICATED MEDIA VAULT INTELLIGENCE ─────
  sh.getRange('A11:P11').merge().setValue('  📎  MEDIA VAULT INTELLIGENCE  (All Media Logged & Breakdown)')
    .setFontSize(12).setFontWeight('bold').setFontColor('#ffffff')
    .setBackground('#4A148C').setHorizontalAlignment('left').setVerticalAlignment('middle');
  sh.setRowHeight(11, 36);

  sh.setRowHeight(12, 48);
  sh.setRowHeight(13, 75);
  // 5 Media KPI Cards across B to P:
  // Images (B:D), Documents (F:H), Audio (J:L), Total Media (N:P)
  kpiCard(sh, 'B12:D12', 'B13:D13', '📸\nImages Logged',
    "=COUNTIF('📎 MEDIA LOG'!G:G,\"image\")",
    '#E1F5FE', '#B3E5FC', '#01579B');
  kpiCard(sh, 'F12:H12', 'F13:H13', '📄\nDocuments & Reports',
    "=COUNTIF('📎 MEDIA LOG'!G:G,\"document\")",
    '#FFF3E0', '#FFE0B2', '#E65100');
  kpiCard(sh, 'J12:L12', 'J13:L13', '🎙️\nVoice Notes & Audio',
    "=COUNTIF('📎 MEDIA LOG'!G:G,\"audio\")",
    '#EDE7F6', '#D1C4E9', '#4527A0');
  kpiCard(sh, 'N12:P12', 'N13:P13', '📎\nTotal Media Files',
    "=IFERROR(COUNTA('📎 MEDIA LOG'!A2:A),0)",
    '#F3E5F5', '#E1BEE7', '#6A1B9A');

  sh.setRowHeight(14, 14);

  // ── ROW 15: SECTION 4: 🚨 OVERDUE ALERTS PANEL ────────────────
  sh.getRange('A15:P15').merge().setValue('  🚨  OVERDUE CONVERSATIONS  (Action Required — SLA: 60 min)')
    .setFontSize(12).setFontWeight('bold').setFontColor('#ffffff')
    .setBackground('#C62828').setHorizontalAlignment('left').setVerticalAlignment('middle');
  sh.setRowHeight(15, 36);

  sh.getRange('A16:G16').setValues([['Phone', 'Name', 'Last Inbound', 'Min Waiting', 'Priority', 'Assigned To', 'Unread']])
    .setFontWeight('bold').setBackground('#FFCDD2').setFontColor('#B71C1C')
    .setHorizontalAlignment('center');
  sh.setRowHeight(16, 34);

  sh.getRange('A17').setFormula(
    "=IFERROR(QUERY('💬 CONVERSATIONS'!A2:Q1000,\"SELECT A,B,G,I,D,E,K WHERE C='🔴 Overdue' ORDER BY G ASC LIMIT 8\",0),\"No overdue conversations ✅\")"
  );

  for (let r = 17; r <= 24; r++) {
    sh.setRowHeight(r, 32);
    if (r % 2 === 0) sh.getRange(`A${r}:P${r}`).setBackground('#FFF8F8');
  }

  sh.setRowHeight(25, 14);

  // ── ROW 26: SECTION 5: 📎 RECENT MEDIA LOG LIVE FEED ──────────
  sh.getRange('A26:P26').merge().setValue('  📎  RECENT MEDIA FILES LOGGED  (Live Vault Feed — Last 8 Files)')
    .setFontSize(12).setFontWeight('bold').setFontColor('#ffffff')
    .setBackground('#6A1B9A').setHorizontalAlignment('left').setVerticalAlignment('middle');
  sh.setRowHeight(26, 36);

  sh.getRange('A27:F27').setValues([['Timestamp', 'Phone', 'Direction', 'Media Type', 'Filename', 'Caption']])
    .setFontWeight('bold').setBackground('#4A148C').setFontColor('#ffffff')
    .setHorizontalAlignment('center');
  sh.setRowHeight(27, 34);

  sh.getRange('A28').setFormula(
    "=IFERROR(QUERY('📎 MEDIA LOG'!B2:J2000,\"SELECT B,D,F,G,H,J ORDER BY B DESC LIMIT 8\",0),\"No media files logged yet\")"
  );

  for (let r = 28; r <= 35; r++) {
    sh.setRowHeight(r, 32);
    if (r % 2 === 0) sh.getRange(`A${r}:P${r}`).setBackground('#FDF7FF');
  }

  sh.setRowHeight(36, 14);

  // ── ROW 37: SECTION 6: 📨 RECENT MESSAGES LIVE FEED ───────────
  sh.getRange('A37:P37').merge().setValue('  📨  RECENT MESSAGES  (Live Communication Feed — Last 12)')
    .setFontSize(12).setFontWeight('bold').setFontColor('#ffffff')
    .setBackground('#1A237E').setHorizontalAlignment('left').setVerticalAlignment('middle');
  sh.setRowHeight(37, 36);

  sh.getRange('A38:F38').setValues([['Timestamp', 'Phone', 'Name', 'Direction', 'Message Text', 'Media']])
    .setFontWeight('bold').setBackground('#283593').setFontColor('#ffffff')
    .setHorizontalAlignment('center');
  sh.setRowHeight(38, 34);

  sh.getRange('A39').setFormula(
    "=IFERROR(QUERY('📝 MESSAGE LOG'!B2:K5000,\"SELECT B,G,H,I,J,K ORDER BY B DESC LIMIT 12\",0),\"No messages logged yet\")"
  );

  for (let r = 39; r <= 50; r++) {
    sh.setRowHeight(r, 32);
    if (r % 2 === 0) sh.getRange(`A${r}:P${r}`).setBackground('#F8F9FA');
  }

  // ── Column widths ──────────────────────────────────────────────
  sh.setColumnWidth(1, 20);   // A spacer
  sh.setColumnWidth(5, 20);   // E spacer
  sh.setColumnWidth(9, 20);   // I spacer
  sh.setColumnWidth(13, 20);  // M spacer

  // Freeze top 2 rows
  sh.setFrozenRows(2);
}

// ════════════════════════════════════════════════════════════════
// HELPER: Add charts to ANALYTICS tab (run after data exists)
// ════════════════════════════════════════════════════════════════
function addChartsToAnalytics() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const analytics = ss.getSheetByName('📈 ANALYTICS');
  if (!analytics) {
    SpreadsheetApp.getUi().alert('Run setupProductionDashboard() first.');
    return;
  }

  // Daily volume chart
  const dailyChart = analytics.newChart()
    .setChartType(Charts.ChartType.COLUMN)
    .addRange(analytics.getRange('A2:D32'))
    .setPosition(1, 6, 0, 0)
    .setOption('title', '📊 Daily Message Volume (Last 30 Days)')
    .setOption('width', 650).setOption('height', 380)
    .setOption('colors', ['#25D366', '#1565C0', '#E65100'])
    .setOption('legend', { position: 'bottom' })
    .build();
  analytics.insertChart(dailyChart);

  // Hourly distribution
  const hourlyChart = analytics.newChart()
    .setChartType(Charts.ChartType.BAR)
    .addRange(analytics.getRange('A36:D60'))
    .setPosition(22, 6, 0, 0)
    .setOption('title', '🕐 Hourly Distribution')
    .setOption('width', 650).setOption('height', 500)
    .setOption('colors', ['#25D366', '#1565C0'])
    .build();
  analytics.insertChart(hourlyChart);

  // Media pie chart
  const mediaChart = analytics.newChart()
    .setChartType(Charts.ChartType.PIE)
    .addRange(analytics.getRange('A78:B82'))
    .setPosition(50, 6, 0, 0)
    .setOption('title', '📎 Media Type Breakdown')
    .setOption('width', 450).setOption('height', 380)
    .setOption('colors', ['#01579B', '#880E4F', '#E65100', '#1A237E'])
    .build();
  analytics.insertChart(mediaChart);

  SpreadsheetApp.getUi().alert('✅ Charts added to ANALYTICS tab!');
}

// ════════════════════════════════════════════════════════════════
// AUTO-OVERDUE UPDATE: Run every 15 min via time-based trigger
// ════════════════════════════════════════════════════════════════
function autoUpdateOverdueStatus() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const config = ss.getSheetByName('⚙️ CONFIG');
  const conv = ss.getSheetByName('💬 CONVERSATIONS');
  if (!config || !conv) return;

  const slaMinutes = config.getRange('B5').getValue() || 60;
  const now = new Date();
  const data = conv.getDataRange().getValues();

  // Column indexes (0-based): Phone=0, Status=2, LastInbound=6, ResponseTime=8
  for (let row = 1; row < data.length; row++) {
    const phone = data[row][0];
    const status = data[row][2];
    const lastInbound = data[row][6];

    if (!phone || !lastInbound) continue;
    if (status === '✅ Resolved' || status === '⏸️ On Hold' || status === '🟢 Active') continue;

    if (status === '🟡 Pending' || status === '🔴 Overdue') {
      const minutesPending = Math.round((now - new Date(lastInbound)) / (1000 * 60));
      // Populate Response Time / Min Waiting (Col I, index 9 in 1-based getRange)
      conv.getRange(row + 1, 9).setValue(minutesPending);

      if (minutesPending > slaMinutes) {
        conv.getRange(row + 1, 3).setValue('🔴 Overdue'); // Col C = Status
      }
    }
  }

  Logger.log('✅ Overdue status updated at ' + now.toISOString());
}

// ════════════════════════════════════════════════════════════════
// SETUP TIMED TRIGGER (run once to activate auto-overdue checks)
// ════════════════════════════════════════════════════════════════
function createOverdueTrigger() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === 'autoUpdateOverdueStatus') ScriptApp.deleteTrigger(t);
  });

  ScriptApp.newTrigger('autoUpdateOverdueStatus')
    .timeBased().everyMinutes(15).create();

  SpreadsheetApp.getUi().alert(
    '✅ Auto-Trigger Created',
    'Overdue status will auto-update every 15 minutes.\n\n' +
    'Conversations with no reply for 60+ min will turn 🔴 Overdue automatically.',
    SpreadsheetApp.getUi().ButtonSet.OK
  );
}
