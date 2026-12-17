'use client';

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';

export type DriverLang = 'en' | 'ml';

const LANG_STORAGE_KEY = 'fleet_driver_lang_v1';

const DRIVER_TRANSLATIONS = {
  en: {
    welcome: 'Welcome',
    activeDriver: 'Active Driver',
    todayLabel: 'Today',
    licenseLabel: 'License',
    languageName: 'English',
    switchLangLabel: 'മലയാളം',
    offlineBanner: 'Offline Mode • Entries saved on device and will sync automatically when online',
    pendingSyncCount: 'pending sync',
    syncNow: 'Sync Now',
    syncing: 'Syncing...',
    syncedAll: 'All synced with cloud',
    // Quick buttons
    navyCalendar: 'Calendar',
    fuelHistory: 'Fuel History',
    addFuel: 'Add Fuel',
    addOdometer: 'Add Odometer',
    addExpense: 'Add Expense',
    reportIssue: 'Report Service / Issue',
    addUber: 'Add Uber',
    logService: 'Mark Service',
    // Duty Toggle & Shifts
    navyDutyActive: 'NAVY DUTY ACTIVE',
    uberDutyActive: 'UBER DUTY ACTIVE',
    navyShiftElapsed: 'Navy Shift Elapsed',
    uberShiftDuration: 'Uber Shift Duration',
    shiftStartedAt: 'Shift started at',
    uberLoginStartedAt: 'Uber login started at',
    switchToUberLogin: 'Switch to Uber Login',
    logoutNavyDuty: 'Logout Navy Duty',
    logoutUberSubmitOdo: 'LOGOUT UBER & SUBMIT DETAILS',
    navyContractShift: 'Navy Contract Shift',
    navyDutyLogin: 'Navy Duty Login',
    navyDutyDesc: 'Start scheduled Navy fleet duty (10-hour standard shift) with starting odometer reading.',
    startNavyDuty: 'Start Navy Duty',
    onDemandPlatform: 'On-Demand Platform',
    uberLogin: 'Uber Login',
    autoHandover: 'Auto-Handover',
    uberDutyDesc: 'Start Uber shift with starting odometer reading. Prompts earnings, cash & trips on logout.',
    startUberDuty: 'Start Uber Duty',
    startOdometerLabel: 'Start Odometer Reading (KM) *',
    navyEndOdometerLabel: 'Navy End Odometer (KM) *',
    closingOdometerLabel: 'Closing Odometer Reading (KM) *',
    prevLastOdometer: 'Last Vehicle Reading',
    firstBaselineOdo: 'First entry — will set baseline odometer',
    checkingPrevOdo: 'Checking last reading...',
    jumpOver600Warn: 'Large odometer jump (> 600 km). Please double-check the meter reading before continuing.',
    confirmJump600Checkbox: 'I verified the meter reading jump over 600 km is correct',
    todayUberEarningsLabel: "Today's Uber Earnings (₹) *",
    noTripsTodayCheckbox: 'No trips today (log ₹0)',
    cashCollectedLabel: 'Cash Collected from Riders (₹) *',
    cashCollectedHint: 'Enter 0 if no cash was collected',
    uberTripsCountOptional: 'Number of Trips (Optional)',
    notesOptional: 'Notes (Optional)',
    cancel: 'Cancel',
    keepWorking: 'Keep Working',
    confirmStartNavy: 'Start Navy Duty & Save Meter',
    logoutNavyStartUber: 'Save Navy End & Start Uber',
    submitOdoLogoutNavy: 'Submit Meter & Logout Navy',
    submitLogoutUber: 'Submit & Logout Uber',
    // Fuel
    fuelDialogTitle: 'Add Fuel Expense',
    fuelDialogSubtitle: 'Record CNG / Petrol amount, quantity, odometer, station name & bill number',
    fuelTypeLabel: 'Select Fuel Type',
    amountSpentLabel: 'Amount Spent (₹) *',
    quantityKg: 'Quantity (Kg)',
    quantityLiters: 'Quantity (Liters)',
    odometerAtFillLabel: 'Odometer at Fill (KM) *',
    fuelStationNameLabel: 'Fuel Station Name',
    fuelBillNumberLabel: 'Bill Number',
    recordFuel: 'Record Fuel',
    // Expenses
    expenseDialogTitle: 'Request reimbursement',
    expenseDialogSubtitle: 'Toll, parking, car wash or a small repair you paid for. Once the admin approves, it is paid with that month\'s salary.',
    expenseTypeLabel: 'Expense Type *',
    expenseAmountLabel: 'Expense Amount (₹) *',
    expenseBillNumberLabel: 'Bill / Receipt Number (Optional)',
    expenseNoteLabel: 'Note / Details',
    submitExpense: 'Send request',
    recentExpensesTitle: 'My Expenses & Reimbursements',
    recentExpensesSubtitle: 'Approved expenses are added to your monthly payout as Reimbursement',
    noExpensesYet: 'No expenses submitted yet',
    // Service / Issues
    issueDialogTitle: 'Report Service / Issue',
    issueDialogSubtitle: 'Report 20K Service done or Tyre, Battery, Noise/Problem, Accident',
    issueTypeLabel: 'Issue / Service Type *',
    issueOdoLabel: 'Current Odometer (KM) *',
    issueNoteLabel: 'Description / Note',
    submitIssue: 'Submit to Admin',
    recentIssuesTitle: 'Reported Service & Vehicle Issues',
    recentIssuesSubtitle: 'Admin adds the repair cost and updates the vehicle service log (₹5,500 per 20K service)',
    noIssuesYet: 'No service reports or issues submitted yet',
    // Edit Lock & Statuses
    editable24h: 'Editable within 24h',
    lockedAfter24h: 'Locked (24h passed)',
    statusPending: 'Pending',
    statusApproved: 'Approved',
    statusRejected: 'Rejected',
    statusReported: 'Sent to Admin',
    statusResolved: 'Logged by Admin',
    reimbursementLabel: 'Reimbursement',
    // Expense categories
    expToll: 'Toll',
    expParking: 'Parking',
    expCarWash: 'Car Wash',
    expSmallRepair: 'Small Repair',
    expOther: 'Other',
    // Issue categories
    issServiceDone: 'Service Done',
    issTyre: 'Tyre',
    issBattery: 'Battery',
    issNoiseProblem: 'Noise / Problem',
    issAccident: 'Accident',
    // Summary Card
    summaryTitle: "Today's Duty & Performance Summary",
    shiftTime: 'Shift Time',
    workingHours: 'Working Hours',
    totalDistance: 'Total Distance',
    fuelExpense: 'Fuel Expense',
    uberEarnings: 'Uber Earnings',
    uberRent: 'Uber Rent',
    netBalance: 'Net Balance',
    cashCollectedShort: 'Cash Collected',
    ongoing: 'Ongoing',
    navyDutyLabel: 'Navy Duty',
    uberDutyLabel: 'Uber Duty',
    offDuty: 'Off Duty',
    dutyCompleted: 'Duty Completed',
    // Bottom Navigation & Earnings UI
    navHome: 'Home',
    navLog: 'Log',
    navEarnings: 'Pay',
    navProfile: 'Me',
    myEarningsTitle: 'My Earnings',
    minimalViewBtn: 'Minimal view',
    detailedViewBtn: 'Detailed view',
    earnedSoFar: 'Earned so far',
    basicPayLabel: 'Basic pay',
    incentiveLabel: 'Incentive',
    bonusLabel: 'Bonus',
    estimatedUntilApproved: 'Estimated until the month is approved',
    onTrackLabel: 'On track',
    missedLabel: 'Missed',
    onShiftLabel: 'On shift',
    bestDayLabel: 'Best day',
    loggingStreakLabel: 'Logging streak',
    recentDaysLabel: 'Recent days',
    applyLeaveBtn: 'Apply leave',
    regulariseDayBtn: 'Regularise a day',
  },
  ml: {
    welcome: 'സ്വാഗതം',
    activeDriver: 'സജീവ ഡ്രൈവർ',
    todayLabel: 'ഇന്ന്',
    licenseLabel: 'ലൈസൻസ്',
    languageName: 'മലയാളം',
    switchLangLabel: 'English',
    offlineBanner: 'ഓഫ്‌ലൈൻ മോഡ് • വിവരങ്ങൾ ഫോണിൽ സേവ് ചെയ്തു, നെറ്റ് വരുമ്പോൾ സിങ്ക് ആകും',
    pendingSyncCount: 'സിങ്ക് ചെയ്യാൻ ബാക്കി',
    syncNow: 'ഇപ്പോൾ സിങ്ക് ചെയ്യുക',
    syncing: 'സിങ്ക് ചെയ്യുന്നു...',
    syncedAll: 'ക്ലൗഡുമായി സിങ്ക് ചെയ്തു',
    // Quick buttons
    navyCalendar: 'കലണ്ടർ',
    fuelHistory: 'ഇന്ധന ചരിത്രം',
    addFuel: 'ഇന്ധനം ചേർക്കുക',
    addOdometer: 'മീറ്റർ റീഡിംഗ്',
    addExpense: 'ചെലവ് ചേർക്കുക',
    reportIssue: 'സർവീസ് / പ്രശ്നം അറിയിക്കുക',
    addUber: 'ഊബർ ചേർക്കുക',
    logService: 'സർവീസ് രേഖപ്പെടുത്തുക',
    // Duty Toggle & Shifts
    navyDutyActive: 'നേവി ഡ്യൂട്ടി സജീവം',
    uberDutyActive: 'ഊബർ ഡ്യൂട്ടി സജീവം',
    navyShiftElapsed: 'നേവി ഡ്യൂട്ടി സമയം',
    uberShiftDuration: 'ഊബർ ഡ്യൂട്ടി സമയം',
    shiftStartedAt: 'ഡ്യൂട്ടി തുടങ്ങിയ സമയം',
    uberLoginStartedAt: 'ഊബർ തുടങ്ങിയ സമയം',
    switchToUberLogin: 'ഊബർ ഡ്യൂട്ടിയിലേക്ക് മാറുക',
    logoutNavyDuty: 'നേവി ഡ്യൂട്ടി അവസാനിപ്പിക്കുക',
    logoutUberSubmitOdo: 'ഊബർ ലോഗ്ഔട്ട് & വിവരങ്ങൾ നൽകുക',
    navyContractShift: 'നേവി കോൺട്രാക്ട് ഷിഫ്റ്റ്',
    navyDutyLogin: 'നേവി ഡ്യൂട്ടി ലോഗിൻ',
    navyDutyDesc: 'സ്റ്റാർട്ട് ഓഡോമീറ്റർ റീഡിംഗ് നൽകി നേവി ഡ്യൂട്ടി ആരംഭിക്കുക.',
    startNavyDuty: 'നേവി ഡ്യൂട്ടി തുടങ്ങുക',
    onDemandPlatform: 'ഓൺ-ഡിമാൻഡ് പ്ലാറ്റ്‌ഫോം',
    uberLogin: 'ഊബർ ലോഗിൻ',
    autoHandover: 'ഓട്ടോ-ഹാൻഡ്ഓവർ',
    uberDutyDesc: 'സ്റ്റാർട്ട് ഓഡോമീറ്റർ റീഡിംഗ് നൽകി ഊബർ ഷിഫ്റ്റ് തുടങ്ങുക.',
    startUberDuty: 'ഊബർ ഡ്യൂട്ടി തുടങ്ങുക',
    startOdometerLabel: 'തുടങ്ങുന്ന ഓഡോമീറ്റർ റീഡിംഗ് (KM) *',
    navyEndOdometerLabel: 'നേവി അവസാന ഓഡോമീറ്റർ (KM) *',
    closingOdometerLabel: 'അവസാന ഓഡോമീറ്റർ റീഡിംഗ് (KM) *',
    prevLastOdometer: 'വാഹനത്തിന്റെ അവസാന റീഡിംഗ്',
    firstBaselineOdo: 'ആദ്യ എൻട്രി — ബേസ്‌ലൈൻ മീറ്റർ ആയി സേവ് ചെയ്യും',
    checkingPrevOdo: 'മുമ്പത്തെ റീഡിംഗ് പരിശോധിക്കുന്നു...',
    jumpOver600Warn: 'മീറ്റർ വ്യത്യാസം 600 കിലോമീറ്ററിൽ കൂടുതലാണ്! സംഖ്യ ശരിയാണോ എന്ന് പരിശോധിക്കുക.',
    confirmJump600Checkbox: '600 km-ൽ കൂടുതലുള്ള മീറ്റർ റീഡിംഗ് ശരിയാണെന്ന് ഞാൻ ഉറപ്പുവരുത്തി',
    todayUberEarningsLabel: 'ഇന്നത്തെ ഊബർ വരുമാനം (₹) *',
    noTripsTodayCheckbox: 'ഇന്ന് ട്രിപ്പുകൾ ഇല്ല (₹0 രേഖപ്പെടുത്തുക)',
    cashCollectedLabel: 'യാത്രക്കാരിൽ നിന്ന് ലഭിച്ച ക്യാഷ് (₹) *',
    cashCollectedHint: 'ക്യാഷ് ലഭിച്ചിട്ടില്ലെങ്കിൽ 0 നൽകുക',
    uberTripsCountOptional: 'ട്രിപ്പുകളുടെ എണ്ണം (നിർബന്ധമില്ല)',
    notesOptional: 'കുറിപ്പ് (നിർബന്ധമില്ല)',
    cancel: 'റദ്ദാക്കുക',
    keepWorking: 'ഡ്യൂട്ടി തുടരുക',
    confirmStartNavy: 'മീറ്റർ സേവ് ചെയ്ത് നേവി തുടങ്ങുക',
    logoutNavyStartUber: 'നേവി അവസാനിപ്പിച്ച് ഊബർ തുടങ്ങുക',
    submitOdoLogoutNavy: 'മീറ്റർ നൽകി നേവി ലോഗ്ഔട്ട് ചെയ്യുക',
    submitLogoutUber: 'വിവരങ്ങൾ നൽകി ഊബർ ലോഗ്ഔട്ട് ചെയ്യുക',
    // Fuel
    fuelDialogTitle: 'ഇന്ധന ചെലവ് ചേർക്കുക',
    fuelDialogSubtitle: 'CNG / പെട്രോൾ തുക, അളവ്, മീറ്റർ, പമ്പ് പേര്, ബിൽ നമ്പർ എന്നിവ നൽകുക',
    fuelTypeLabel: 'ഇന്ധനം തിരഞ്ഞെടുക്കുക',
    amountSpentLabel: 'തുക (₹) *',
    quantityKg: 'അളവ് (Kg)',
    quantityLiters: 'അളവ് (ലിറ്റർ)',
    odometerAtFillLabel: 'ഇന്ധനം നിറയ്ക്കുമ്പോഴുള്ള മീറ്റർ (KM) *',
    fuelStationNameLabel: 'പമ്പ് / സ്റ്റേഷൻ പേര്',
    fuelBillNumberLabel: 'ബിൽ നമ്പർ',
    recordFuel: 'ഇന്ധനം സേവ് ചെയ്യുക',
    // Expenses
    expenseDialogTitle: 'റീഇംബേഴ്സ്മെന്റ് അപേക്ഷ',
    expenseDialogSubtitle: 'നിങ്ങൾ അടച്ച ടോൾ, പാർക്കിംഗ്, വാഷ്, ചെറിയ റിപ്പയർ. അഡ്മിൻ അംഗീകരിച്ചാൽ ആ മാസത്തെ ശമ്പളത്തോടൊപ്പം ലഭിക്കും.',
    expenseTypeLabel: 'ചെലവിന്റെ വിഭാഗം *',
    expenseAmountLabel: 'തുക (₹) *',
    expenseBillNumberLabel: 'ബിൽ / രസീത് നമ്പർ (നിർബന്ധമില്ല)',
    expenseNoteLabel: 'വിവരങ്ങൾ / കുറിപ്പ്',
    submitExpense: 'അപേക്ഷ അയക്കുക',
    recentExpensesTitle: 'എന്റെ ചെലവുകളും റീഇംബേഴ്സ്മെന്റും',
    recentExpensesSubtitle: 'അഡ്മിൻ അംഗീകരിച്ച ചെലവുകൾ പ്രതിമാസ പേഔട്ടിൽ ചേർക്കുന്നതാണ്',
    noExpensesYet: 'ചെലവുകൾ ഒന്നും രേഖപ്പെടുത്തിയിട്ടില്ല',
    // Service / Issues
    issueDialogTitle: 'സർവീസ് / പ്രശ്നം അറിയിക്കുക',
    issueDialogSubtitle: '20K സർവീസ്, ടയർ, ബാറ്ററി, ശബ്ദം/തകരാർ, അപകടം എന്നിവ അറിയിക്കുക',
    issueTypeLabel: 'പ്രശ്നം / സർവീസ് തരം *',
    issueOdoLabel: 'ഇപ്പോഴത്തെ ഓഡോമീറ്റർ (KM) *',
    issueNoteLabel: 'വിവരണം / കുറിപ്പ്',
    submitIssue: 'അഡ്മിന് അയയ്ക്കുക',
    recentIssuesTitle: 'അറിയിച്ച സർവീസുകളും തകരാറുകളും',
    recentIssuesSubtitle: 'അഡ്മിൻ തുക ചേർക്കുമ്പോൾ വാഹന സർവീസ് ലോഗിൽ അപ്ഡേറ്റ് ആകും (20K സർവീസ് ₹5,500)',
    noIssuesYet: 'സർവീസ് / പ്രശ്നങ്ങൾ ഒന്നും റിപ്പോർട്ട് ചെയ്തിട്ടില്ല',
    // Edit Lock & Statuses
    editable24h: '24 മണിക്കൂറിനുള്ളിൽ തിരുത്താം',
    lockedAfter24h: 'ലോക്ക് ചെയ്തു (24 മണിക്കൂർ കഴിഞ്ഞു)',
    statusPending: 'പരിശോധനയിൽ',
    statusApproved: 'അംഗീകരിച്ചു',
    statusRejected: 'നിരസിച്ചു',
    statusReported: 'അഡ്മിന് അയച്ചു',
    statusResolved: 'ലോഗ് ചെയ്തു',
    reimbursementLabel: 'റീഇംബേഴ്സ്മെന്റ്',
    // Expense categories
    expToll: 'ടോൾ',
    expParking: 'പാർക്കിംഗ്',
    expCarWash: 'കാർ വാഷ്',
    expSmallRepair: 'ചെറിയ റിപ്പയർ',
    expOther: 'മറ്റുള്ളവ',
    // Issue categories
    issServiceDone: 'സർവീസ് പൂർത്തിയായി',
    issTyre: 'ടയർ',
    issBattery: 'ബാറ്ററി',
    issNoiseProblem: 'ശബ്ദം / തകരാർ',
    issAccident: 'അപകടം',
    // Summary Card
    summaryTitle: 'ഇന്നത്തെ ഡ്യൂട്ടി & പ്രവർത്തന സംഗ്രഹം',
    shiftTime: 'ഡ്യൂട്ടി സമയം',
    workingHours: 'പ്രവൃത്തി മണിക്കൂർ',
    totalDistance: 'ആകെ ദൂരം',
    fuelExpense: 'ഇന്ധന ചെലവ്',
    uberEarnings: 'ഊബർ വരുമാനം',
    uberRent: 'ഊബർ വാടക',
    netBalance: 'അറ്റ വരുമാനം',
    cashCollectedShort: 'ലഭിച്ച ക്യാഷ്',
    ongoing: 'നടക്കുന്നു',
    navyDutyLabel: 'നേവി ഡ്യൂട്ടി',
    uberDutyLabel: 'ഊബർ ഡ്യൂട്ടി',
    offDuty: 'ഡ്യൂട്ടി ഇല്ല',
    dutyCompleted: 'ഡ്യൂട്ടി പൂർത്തിയായി',
    // Bottom Navigation & Earnings UI
    navHome: 'ഹോം',
    navLog: 'ലോഗ്',
    navEarnings: 'ശമ്പളം',
    navProfile: 'ഞാൻ',
    myEarningsTitle: 'എന്റെ വരുമാനം',
    minimalViewBtn: 'മിനിമൽ വ്യൂ',
    detailedViewBtn: 'വിശദമായ വ്യൂ',
    earnedSoFar: 'ഇതുവരെയുള്ള വരുമാനം',
    basicPayLabel: 'അടിസ്ഥാന ശമ്പളം',
    incentiveLabel: 'ഇൻസെന്റീവ്',
    bonusLabel: 'ബോണസ്',
    estimatedUntilApproved: 'മാസം അംഗീകരിക്കുന്നതുവരെ ഏകദേശ കണക്ക്',
    onTrackLabel: 'ലക്ഷ്യത്തിലേക്ക്',
    missedLabel: 'നഷ്ടമായി',
    onShiftLabel: 'ഡ്യൂട്ടിയിൽ',
    bestDayLabel: 'മികച്ച ദിവസം',
    loggingStreakLabel: 'തുടർച്ചയായ ദിവസങ്ങൾ',
    recentDaysLabel: 'കഴിഞ്ഞ ദിവസങ്ങൾ',
    applyLeaveBtn: 'അവധി അപേക്ഷിക്കുക',
    regulariseDayBtn: 'ദിവസം റെഗുലറൈസ് ചെയ്യുക',
  },
} as const;

export type DriverTranslationKey = keyof (typeof DRIVER_TRANSLATIONS)['en'];

interface DriverLangContextValue {
  lang: DriverLang;
  setLang: (next: DriverLang) => void;
  toggleLang: () => void;
  t: (typeof DRIVER_TRANSLATIONS)['en'] | (typeof DRIVER_TRANSLATIONS)['ml'];
}

const DriverLangContext = createContext<DriverLangContextValue>({
  lang: 'en',
  setLang: () => {},
  toggleLang: () => {},
  t: DRIVER_TRANSLATIONS.en,
});

export function DriverLangProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<DriverLang>('en');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const saved = localStorage.getItem(LANG_STORAGE_KEY);
      if (saved === 'ml' || saved === 'en') {
        setLangState(saved);
      }
    } catch {
      // Ignore storage error
    }
  }, []);

  const setLang = useCallback((next: DriverLang) => {
    setLangState(next);
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(LANG_STORAGE_KEY, next);
      } catch {
        // Ignore storage error
      }
    }
  }, []);

  const toggleLang = useCallback(() => {
    setLang(lang === 'en' ? 'ml' : 'en');
  }, [lang, setLang]);

  const t = DRIVER_TRANSLATIONS[lang] as any;

  return React.createElement(
    DriverLangContext.Provider,
    { value: { lang, setLang, toggleLang, t } },
    children
  );
}

export function useDriverLang() {
  return useContext(DriverLangContext);
}
