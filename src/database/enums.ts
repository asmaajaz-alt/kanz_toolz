export const userStatuses = ['ACTIVE', 'SUSPENDED', 'DELETED'] as const;
export const approvalStatuses = [
  'DRAFT',
  'PENDING_REVIEW',
  'APPROVED',
  'REJECTED',
] as const;
export const conditionGrades = ['EXCELLENT', 'GOOD', 'FAIR', 'DAMAGED'] as const;
export const operationalStatuses = [
  'ACTIVE',
  'MAINTENANCE',
  'UNAVAILABLE',
  'RETIRED',
] as const;
export const categoryRequestStatuses = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export const packageTypes = ['CURATED', 'CUSTOM'] as const;
export const cartStatuses = ['ACTIVE', 'CHECKED_OUT', 'ABANDONED'] as const;
export const quoteStatuses = [
  'PENDING',
  'CONFIRMED',
  'EXPIRED',
  'CANCELLED',
] as const;
export const orderStatuses = [
  'PENDING',
  'ASSIGNED',
  'SENT',
  'RECEIVED',
  'IN_RENTAL',
  'RETURNED',
  'QUALITY_CHECKED',
  'CLOSED',
  'CANCELLED',
] as const;
export const orderItemStatuses = [
  'PENDING',
  'PICKUP_PENDING',
  'IN_TRANSIT',
  'DELIVERED',
  'RENTED',
  'RETURN_PENDING',
  'RETURNED',
  'CANCELLED',
] as const;
export const taskTypes = [
  'DELIVERY_TO_CLIENT',
  'RETURN_PICKUP',
] as const;
export const taskStatuses = [
  'PENDING',
  'ASSIGNED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
] as const;
export const inspectionStages = ['PRE_DELIVERY', 'RETURN'] as const;
export const insuranceDecisions = ['GOOD', 'NOT_GOOD'] as const;
export const insuranceStatuses = [
  'PENDING',
  'COLLECTED',
  'REFUNDED',
  'RETAINED',
] as const;
export const paymentMethods = ['CASH', 'ONLINE_MOCK'] as const;
export const paymentStatuses = ['PENDING', 'PAID', 'FAILED'] as const;
export const payoutMethods = ['CASH', 'BANK_TRANSFER', 'ONLINE_MOCK'] as const;
export const newPayoutMethods = ['CASH', 'ONLINE_MOCK'] as const;
export const payoutStatuses = [
  'PENDING',
  'APPROVED',
  'PROCESSING',
  'PAID',
  'FAILED',
] as const;
export const ledgerEntryTypes = [
  'RENTAL_REVENUE',
  'PLATFORM_COMMISSION',
  'OWNER_EARNING',
  'DELIVERY_REVENUE',
  'TECHNICIAN_REVENUE',
  'INSURANCE_COLLECTED',
  'INSURANCE_REFUNDED',
  'INSURANCE_RETAINED',
  'CHECKOUT_PAYMENT_COLLECTED',
  'OWNER_PAYOUT_PAID',
] as const;
export const technicianReservationStatuses = [
  'PENDING',
  'CONFIRMED',
  'COMPLETED',
  'CANCELLED',
] as const;
export const addressTypes = ['HOME', 'WORK', 'OTHER'] as const;
export const otpPurposes = ['REGISTRATION', 'PASSWORD_RESET'] as const;
export const reviewTargetTypes = ['OWNER', 'TOOL'] as const;
