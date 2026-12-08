"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isCalendarDate = isCalendarDate;
exports.isArrivalDateEligible = isArrivalDateEligible;
function isCalendarDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
        return false;
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
function isArrivalDateEligible(value, nowMillis) {
    if (!isCalendarDate(value) || !Number.isFinite(nowMillis))
        return false;
    return value >= new Date(nowMillis).toISOString().slice(0, 10);
}
