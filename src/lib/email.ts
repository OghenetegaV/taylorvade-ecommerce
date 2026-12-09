// src/lib/email.ts
// Entry point kept for existing imports. The email system lives in
// src/lib/emails/: core.ts (layout, sending, once-only log, unsubscribe),
// customer.ts (shopper emails), store.ts (team alerts), jobs.ts (scheduled).

export {
  sendSubscriberCouponEmail,
  sendOrderConfirmationEmail,
  sendOrderStatusEmail,
  sendAccountWelcomeEmail,
} from "./emails/customer";

export {
  notifyNewOrder as sendOrderNotificationEmail,
  notifyNewOrder,
  notifyOrderStatus,
  notifyPaymentFailed,
  notifyLowStock,
  notifyNewSubscriber,
  notifyNewAccount,
  notifyNewReview,
  notifyStockAlertRequest,
} from "./emails/store";
