import { dataStore } from '../dataStore.js';
import { auditLogger } from './auditLogger.js';
import { outlookService } from './outlookService.js';

class SubscriptionService {
  constructor() {
    this.intervalHandle = null;
    this.checkIntervalMs = 12 * 60 * 60 * 1000; // Check every 12 hours
  }

  startWorker() {
    if (this.intervalHandle) return;

    console.log('🛡️ Starting Microsoft Graph Webhook Subscription Watchdog Worker...');
    // Initial check after 10 seconds of boot
    setTimeout(() => this.checkAndRenew(), 10000);

    // Run every 12 hours
    this.intervalHandle = setInterval(() => this.checkAndRenew(), this.checkIntervalMs);
  }

  stopWorker() {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }

  async checkAndRenew() {
    const cfg = dataStore.getConfig();
    const sub = cfg.graphSubscription;
    if (!sub || !sub.expirationDateTime) {
      console.log('📡 Graph Subscription Watchdog: No active subscription found.');
      return;
    }

    const expiresAt = new Date(sub.expirationDateTime).getTime();
    const now = Date.now();
    const hoursRemaining = (expiresAt - now) / (1000 * 3600);

    console.log(`📡 Graph Subscription Watchdog: ${Math.round(hoursRemaining)}h remaining until expiration.`);

    // If less than 48 hours remaining, renew
    if (hoursRemaining < 48) {
      await this.renewNow();
    }
  }

  async renewNow() {
    const traceId = auditLogger.startTrace('graph_subscription', 'Microsoft Graph Webhook Renewal');
    try {
      const cfg = dataStore.getConfig();
      const currentSub = cfg.graphSubscription || {};

      // Try real Graph API renewal if Outlook is connected
      if (outlookService.isConnected() && currentSub.id) {
        try {
          auditLogger.addStep(traceId, 'Attempt Live Graph API Renewal', 'OK', {
            subscriptionId: currentSub.id
          });

          const result = await outlookService.renewGraphSubscription(currentSub.id);

          auditLogger.addStep(traceId, 'Live Graph API Renewal', 'OK', result);
          auditLogger.finishTrace(traceId, 'SUCCESS', {
            message: 'Subscription renewed via live Microsoft Graph API',
            subscription: result
          });

          console.log('✅ Microsoft Graph Subscription renewed via live API! New expiration:', result.expirationDateTime);
          return { success: true, subscription: result, live: true };
        } catch (graphErr) {
          console.warn('⚠️ Live Graph renewal failed:', graphErr.message);
          auditLogger.addStep(traceId, 'Live Renewal Failed', 'WARNING', {
            error: graphErr.message
          });
        }
      }

      // Live Graph API not connected or failed
      const warnMsg = 'Microsoft Graph API is disconnected or renewal failed. Live Outlook webhook subscription cannot be refreshed automatically.';
      auditLogger.addStep(traceId, 'Graph API Disconnected', 'WARNING', { message: warnMsg });
      
      const updatedSub = {
        ...currentSub,
        status: outlookService.isConnected() ? 'WARNING' : 'DISCONNECTED',
        lastError: warnMsg,
        lastCheckedAt: new Date().toISOString()
      };

      dataStore.updateConfig({ graphSubscription: updatedSub });

      auditLogger.finishTrace(traceId, 'WARNING', {
        reason: warnMsg,
        subscription: updatedSub
      });

      console.warn('⚠️ Microsoft Graph Subscription warning:', warnMsg);
      return { success: false, error: warnMsg, subscription: updatedSub, live: false };
    } catch (err) {

      auditLogger.finishTrace(traceId, 'ERROR', null, err);
      console.error('Failed to renew Graph subscription:', err);
      return { success: false, error: err.message };
    }
  }

  getStatus() {
    const cfg = dataStore.getConfig();
    const sub = cfg.graphSubscription || {};
    const expiresAt = sub.expirationDateTime ? new Date(sub.expirationDateTime).getTime() : 0;
    const hoursRemaining = expiresAt > 0 ? Math.max(0, Math.round((expiresAt - Date.now()) / (1000 * 3600))) : 0;

    return {
      active: sub.status === 'ACTIVE' && expiresAt > Date.now(),
      subscriptionId: sub.id || 'not-configured',
      clientState: sub.clientState || '',
      expirationDateTime: sub.expirationDateTime,
      hoursRemaining,
      resource: sub.resource || "me/mailFolders('Inbox')/messages",
      notificationUrl: sub.notificationUrl || 'not-configured',
      outlookConnected: outlookService.isConnected()
    };
  }
}

export const subscriptionService = new SubscriptionService();
