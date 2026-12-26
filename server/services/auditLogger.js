class AuditLogger {
  constructor(maxLogs = 100) {
    this.maxLogs = maxLogs;
    this.logs = [];
    this.activeTraces = new Map();
  }

  startTrace(pipeline, title, requestPayload = null) {
    const id = `trc_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const trace = {
      id,
      timestamp: new Date().toISOString(),
      startTime: Date.now(),
      pipeline, // 'whatsapp_inbound' | 'outlook_outbound' | 'graph_subscription' | 'test_sandbox'
      title,
      status: 'PROCESSING',
      durationMs: 0,
      steps: [],
      requestPayload,
      responsePayload: null,
      error: null
    };

    this.activeTraces.set(id, trace);
    return id;
  }

  addStep(traceId, name, status = 'OK', details = null) {
    const trace = this.activeTraces.get(traceId);
    if (!trace) return;

    trace.steps.push({
      name,
      status, // 'OK' | 'WARNING' | 'FAILED'
      timestamp: new Date().toISOString(),
      durationMs: Date.now() - trace.startTime,
      details
    });
  }

  finishTrace(traceId, status = 'SUCCESS', responsePayload = null, error = null) {
    const trace = this.activeTraces.get(traceId);
    if (!trace) return;

    trace.status = status;
    trace.durationMs = Date.now() - trace.startTime;
    trace.responsePayload = responsePayload;
    if (error) {
      trace.error = typeof error === 'string' ? error : error.message || String(error);
    }

    this.activeTraces.delete(traceId);

    // Add to completed logs
    this.logs.unshift(trace);
    if (this.logs.length > this.maxLogs) {
      this.logs = this.logs.slice(0, this.maxLogs);
    }

    return trace;
  }

  logImmediate(pipeline, title, status, durationMs, details = {}, error = null) {
    const id = `trc_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const log = {
      id,
      timestamp: new Date().toISOString(),
      pipeline,
      title,
      status,
      durationMs,
      steps: [
        {
          name: 'Direct Execution',
          status: status === 'SUCCESS' ? 'OK' : 'FAILED',
          timestamp: new Date().toISOString(),
          durationMs,
          details
        }
      ],
      requestPayload: details.request || null,
      responsePayload: details.response || details,
      error
    };

    this.logs.unshift(log);
    if (this.logs.length > this.maxLogs) {
      this.logs = this.logs.slice(0, this.maxLogs);
    }
    return log;
  }

  getLogs(limit = 50, filterPipeline = null) {
    let list = this.logs;
    if (filterPipeline && filterPipeline !== 'ALL') {
      list = list.filter(l => l.pipeline === filterPipeline);
    }
    return list.slice(0, limit);
  }

  clearLogs() {
    this.logs = [];
  }
}

export const auditLogger = new AuditLogger(100);
