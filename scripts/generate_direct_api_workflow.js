import fs from 'fs';
import path from 'path';

const raw = fs.readFileSync('WhatsApp-Outlook Cloud API 2.json', 'utf8');
const wf = JSON.parse(raw);

const replacements = {
  'Lookup Thread1': {
    name: 'Lookup Thread (DMH API)',
    type: 'n8n-nodes-base.httpRequest',
    typeVersion: 4.2,
    parameters: {
      method: 'GET',
      url: '={{ $env.DMH_API_URL || "http://localhost:3001" }}/api/conversations/lookup',
      sendQuery: true,
      queryParameters: {
        parameters: [
          { name: 'phone', value: '={{ $json.phone }}' }
        ]
      },
      options: {}
    }
  },
  'Save New Thread1': {
    name: 'Save New Thread (DMH API)',
    type: 'n8n-nodes-base.httpRequest',
    typeVersion: 4.2,
    parameters: {
      method: 'POST',
      url: '={{ $env.DMH_API_URL || "http://localhost:3001" }}/api/conversations',
      sendBody: true,
      specifyBody: 'json',
      jsonBody: '={{ JSON.stringify({ phone: $("Extract Message Data1").item.json.phone, name: $("Extract Message Data1").item.json.pushName || "", status: "🟡 Pending", priority: "🟢 Normal", assignedTo: "", firstContact: $now.toISO(), lastInbound: $now.toISO(), outlookThreadId: $("Get Sent Message1").item.json.conversationId, outlookMessageId: $("Get Sent Message1").item.json.id }) }}',
      options: {}
    }
  },
  'Touch Existing Thread1': {
    name: 'Touch Existing Thread (DMH API)',
    type: 'n8n-nodes-base.httpRequest',
    typeVersion: 4.2,
    parameters: {
      method: 'PATCH',
      url: '={{ $env.DMH_API_URL || "http://localhost:3001" }}/api/conversations/touch',
      sendBody: true,
      specifyBody: 'json',
      jsonBody: '={{ JSON.stringify({ phone: $("Extract Message Data1").item.json.phone, name: $("Extract Message Data1").item.json.pushName || "", status: "🟡 Pending", lastInbound: $now.toISO(), outlookMessageId: $("Prepare Outlook Email2").item.json.outlookMessageId, outlookThreadId: $("Prepare Outlook Email2").item.json.outlookThreadId }) }}',
      options: {}
    }
  },
  'Log Inbound to Sheet1': {
    name: 'Log Inbound (DMH API)',
    type: 'n8n-nodes-base.httpRequest',
    typeVersion: 4.2,
    parameters: {
      method: 'POST',
      url: '={{ $env.DMH_API_URL || "http://localhost:3001" }}/api/messages/inbound',
      sendBody: true,
      specifyBody: 'json',
      jsonBody: '={{ JSON.stringify({ phone: $("Extract Message Data1").item.json.phone, name: $("Extract Message Data1").item.json.pushName || "", direction: "inbound", messageText: $("Extract Message Data1").item.json.message || "", mediaType: $("Extract Message Data1").item.json.mediaType || "text", mediaFilename: $("Merge Media with Message1").isExecuted ? $("Merge Media with Message1").item.json.attachmentFileName : ($("Extract Message Data1").item.json.fileName || ""), handledBy: "bridge", outlookMessageId: $("Prepare Outlook Email2").item.json.outlookMessageId || "", conversationId: $("Prepare Outlook Email2").item.json.outlookThreadId || "", deliveryStatus: "sent" }) }}',
      options: {}
    }
  },
  'Log Media Inbound': {
    name: 'Log Media Inbound (DMH API)',
    type: 'n8n-nodes-base.httpRequest',
    typeVersion: 4.2,
    parameters: {
      method: 'POST',
      url: '={{ $env.DMH_API_URL || "http://localhost:3001" }}/api/media/inbound',
      sendBody: true,
      specifyBody: 'json',
      jsonBody: '={{ JSON.stringify({ phone: $json.phone, name: $json.pushName || "", direction: "inbound", mediaType: $json.mediaType || "", filename: $json.attachmentFileName || "", mimeType: $json.mimeType || "", caption: $json.message || "", whatsappMediaId: $json.mediaId || "", sizeEst: $binary && $binary.data && $binary.data.fileSize ? Math.round($binary.data.fileSize / 1024) + " KB" : "" }) }}',
      options: {}
    }
  },
  'Save Staff Thread1': {
    name: 'Save Staff Thread (DMH API)',
    type: 'n8n-nodes-base.httpRequest',
    typeVersion: 4.2,
    parameters: {
      method: 'PATCH',
      url: '={{ $env.DMH_API_URL || "http://localhost:3001" }}/api/conversations/staff-reply',
      sendBody: true,
      specifyBody: 'json',
      jsonBody: '={{ JSON.stringify({ phone: $("Extract Phone from Subject1").item.json.phone, status: "🟢 Active", lastOutbound: $now.toISO(), outlookMessageId: $("Extract Phone from Subject1").item.json.id, conversationId: $("Extract Phone from Subject1").item.json.conversationId }) }}',
      options: {}
    }
  },
  'Log Outbound to Sheet1': {
    name: 'Log Outbound (DMH API)',
    type: 'n8n-nodes-base.httpRequest',
    typeVersion: 4.2,
    parameters: {
      method: 'POST',
      url: '={{ $env.DMH_API_URL || "http://localhost:3001" }}/api/messages/outbound',
      sendBody: true,
      specifyBody: 'json',
      jsonBody: '={{ JSON.stringify({ phone: $("Extract Phone from Subject1").item.json.phone, direction: "outbound", messageText: $("Extract Phone from Subject1").item.json.replyText || "", handledBy: $("Get Notified Message1").item.json.from?.emailAddress?.address || "Staff", responseTimeMin: Math.round((Date.now() - new Date($("Get Notified Message1").item.json.receivedDateTime).getTime()) / 60000), outlookMessageId: $("Extract Phone from Subject1").item.json.id, conversationId: $("Extract Phone from Subject1").item.json.conversationId, deliveryStatus: "sent", mediaType: $("Process Attachments1").isExecuted ? ($("Process Attachments1").item.json.waType || "") : "", mediaFilename: $("Process Attachments1").isExecuted ? ($("Process Attachments1").item.json.fileName || "") : "" }) }}',
      options: {}
    }
  },
  'Log Media Outbound': {
    name: 'Log Media Outbound (DMH API)',
    type: 'n8n-nodes-base.httpRequest',
    typeVersion: 4.2,
    parameters: {
      method: 'POST',
      url: '={{ $env.DMH_API_URL || "http://localhost:3001" }}/api/media/outbound',
      sendBody: true,
      specifyBody: 'json',
      jsonBody: '={{ JSON.stringify({ phone: $("Extract Phone from Subject1").item.json.phone, direction: "outbound", mediaType: $("Process Attachments1").item.json.waType || "", filename: $("Process Attachments1").item.json.fileName || "attachment", mimeType: $("Process Attachments1").item.json.contentType || "", caption: $("Process Attachments1").item.json.caption || "", outlookMessageId: $("Extract Phone from Subject1").item.json.id }) }}',
      options: {}
    }
  }
};

// Update nodes
wf.name = 'WhatsApp-Outlook DMH Direct API';
wf.nodes = wf.nodes.map(node => {
  const repl = replacements[node.name];
  if (repl) {
    return {
      ...node,
      name: repl.name,
      type: repl.type,
      typeVersion: repl.typeVersion,
      parameters: repl.parameters,
      credentials: undefined
    };
  }
  return node;
});

// Update connections table (map old names to new names)
const newConnections = {};
for (const [sourceNode, conn] of Object.entries(wf.connections)) {
  const newSourceName = replacements[sourceNode]?.name || sourceNode;
  const updatedConn = {};
  for (const [connType, branches] of Object.entries(conn)) {
    updatedConn[connType] = branches.map(branch => 
      branch.map(target => ({
        ...target,
        node: replacements[target.node]?.name || target.node
      }))
    );
  }
  newConnections[newSourceName] = updatedConn;
}
wf.connections = newConnections;

// Also update code references to $('Lookup Thread1') if any
wf.nodes.forEach(node => {
  if (node.parameters?.jsCode) {
    node.parameters.jsCode = node.parameters.jsCode.replace(/Lookup Thread1/g, 'Lookup Thread (DMH API)');
  }
});

fs.writeFileSync('WhatsApp-Outlook Direct API.json', JSON.stringify(wf, null, 2), 'utf8');
console.log('✅ Successfully generated WhatsApp-Outlook Direct API.json with all 8 nodes replaced!');
