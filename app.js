(() => {
  'use strict';

  // =========================================================================
  // Constants & Storage Keys
  // =========================================================================
  const STORAGE_KEYS = {
    tasks: 'focuskeep_tasks_v1',
    settings: 'focuskeep_settings_v1',
    history: 'focuskeep_history_v1',
    aiKey: 'focuskeep_ai_key_v1',
    session: 'focuskeep_active_session_v1',
  };

  const DEFAULT_TITLE = 'Focus Keep: Voice Interval & Task Timer';
  const CMD_CONFIRM_TIMEOUT_SEC = 10;
  const ALL_DONE_TIMEOUT_SEC = 15;
  const NOEL_INITIAL_LISTEN_MS = 4500;
  const NOEL_FOLLOWUP_LISTEN_MS = 3000;
  const DYNAMIC_TTS_TIMEOUT_MS = 4500;

  const CURATED_TIMEZONES = [
    'Asia/Kolkata',
    'America/New_York',
    'America/Chicago',
    'America/Denver',
    'America/Los_Angeles',
    'Europe/London',
    'Europe/Berlin',
    'Europe/Paris',
    'Asia/Dubai',
    'Asia/Singapore',
    'Asia/Tokyo',
    'Australia/Sydney',
    'Pacific/Auckland',
    'UTC',
  ];

  // =========================================================================
  // Application State
  // =========================================================================
  const detectedTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

  const state = {
    view: 'step1', // 'step1' | 'step2' | 'focus'
    tasks: [],
    history: [],
    voiceMode: true,
    micMode: true,
    musicEnabled: false,
    musicPreset: 'deep_focus', // 'calm_flow' (10 Hz) | 'deep_focus' (14 Hz) | 'peak_gamma' (40 Hz)
    musicVolume: 35,
    planViewMode: 'bar', // 'bar' | 'calendar'
    focusHideCompleted: false,
    focusCalZoom: 'all', // 'all' | '1h'
    userName: 'Danny',
    voiceName: 'en-US-AvaMultilingualNeural',
    voiceRate: 0,
    voicePitch: 0,
    micSensitivity: 5,
    chimesEnabled: true,
    useWhisperStt: true,
    whisperAvailable: false,
    osVoiceAvailable: false,
    osVoiceActive: false,
    micDeviceIndex: -1,
    sseSource: null,
    lastOsCommandKey: '',
    lastOsCommandAt: 0,
    lastVoiceCommandText: '',
    lastVoiceIntentKey: '',
    lastVoiceCommandAt: 0,
    lastWakeTriggeredAt: 0,
    lastSpokenText: '',
    lastSpokenAt: 0,
    currentSpeakingText: '',
    conversationHistory: [],
    learned: { exact: {}, templates: [] },
    geminiApiKey: '',
    serverAiConfigured: false,
    timezone: detectedTz,
    milestoneCues: true,

    // Single announcement interval (stored in total seconds; always reset to 0 for a new timer)
    totalSeconds: 0,
    pinnedEndClock: '', // optional "HH:MM" when user chose Or End At (Clock)
    pinnedEndEpochMs: 0, // exact locked target epoch ms
    timeIntervalSeconds: 0,
    announceMode: 'remaining', // 'remaining' | 'elapsed' | 'both'
    announceTarget: 'total', // 'total' | 'deadline'
    announceItems: {
      remaining: true,
      elapsed: false,
      currentTask: false,
      taskCount: false,
      nextDeadline: false,
      clockTime: false,
    },

    // Runtime timer state
    status: 'idle', // 'idle' | 'running' | 'paused'
    totalMs: 0,
    elapsedBeforePauseMs: 0,
    runStartEpochMs: 0,
    sessionOriginEpochMs: 0,
    pausedAtEpochMs: 0,
    parallelTaskIds: [],
    announcementTaskId: null,
    pauseTickerHandle: null,
    timedPauseEndMs: 0,
    timedPauseNextAnnounceMs: 0,
    timedPauseHandle: null,
    pauseAnnounceIntervalSec: 0,
    nextTimeAnnounceMs: 0,
    halfwayAnnounced: false,
    finalMinuteAnnounced: false,
    snoozedCount: 0,
    timerTickHandle: null,
    timerWorker: null,
    wakeLock: null,
    pipWindow: null,
    lastFaviconKey: '',

    // Reflection notes attached to current session
    currentReflectionNotes: null, // { cue, process, association, impact }
    pendingRemainingTasks: [],

    // Voice Command 10s Confirmation modal state
    cmdConfirmOpen: false,
    cmdConfirmNoTimeout: false,
    cmdConfirmAction: null,
    cmdConfirmTaskId: null,
    cmdConfirmPayload: null,
    cmdConfirmRemainingSec: CMD_CONFIRM_TIMEOUT_SEC,
    cmdConfirmTickHandle: null,

    // Voice Interval Value Modal state (10s)
    intervalWizardOpen: false,
    intervalWizardRemainingSec: CMD_CONFIRM_TIMEOUT_SEC,
    intervalWizardTickHandle: null,

    // All Tasks Done Choice modal state
    allDoneOpen: false,
    allDoneRemainingSec: ALL_DONE_TIMEOUT_SEC,
    allDoneTickHandle: null,

    // Sequential Speech Queue state (Zero Overlapping Voices + Generation Guard)
    speechQueue: [],
    speechWorkerRunning: false,
    speechGeneration: 0,
    activeSpeechCancel: null,
    isSpeaking: false,
    lastSpeakEndedAt: 0,
    chimeAudioCtx: null,

    // Mic / VAD / Noel Wake-Word state
    recognition: null,
    recognitionActive: false,
    vadStream: null,
    vadAudioCtx: null,
    vadAnalyser: null,
    vadIntervalId: null,
    micMeterIntervalId: null,
    liveMicLevel: 0,
    lastVoiceActivityAt: 0,
    vadSpeechFrames: 0,
    noelState: 'idle', // 'idle' | 'wake_check' | 'listening_initial' | 'listening_followup'
    noelTimeoutHandle: null,
    noelDebounceHandle: null,
    toastTimer: null,

    // Reflection checklist state (5 questions)
    reflectionAnswers: { q1: null, q2: null, q3: null, q4: null, q5: null },
    carriedOverMessage: '',
    draggedTaskId: null,
  };

  // =========================================================================
  // DOM References
  // =========================================================================
  const el = {
    headerSubtitle: document.getElementById('headerSubtitle'),
    liveClock: document.getElementById('liveClock'),
    timezoneSelect: document.getElementById('timezoneSelect'),

    openHistoryBtn: document.getElementById('openHistoryBtn'),
    timerVoiceControls: document.getElementById('timerVoiceControls'),
    voiceModeBtn: document.getElementById('voiceModeBtn'),
    voiceModeLabel: document.getElementById('voiceModeLabel'),
    micModeBtn: document.getElementById('micModeBtn'),
    micModeLabel: document.getElementById('micModeLabel'),
    focusMusicBtn: document.getElementById('focusMusicBtn'),
    focusMusicLabel: document.getElementById('focusMusicLabel'),
    focusMusicPopover: document.getElementById('focusMusicPopover'),
    closeFocusMusicPopover: document.getElementById('closeFocusMusicPopover'),
    focusMusicToggle: document.getElementById('focusMusicToggle'),
    focusMusicToggleTitle: document.getElementById('focusMusicToggleTitle'),
    musicPresetList: document.getElementById('musicPresetList'),
    focusMusicVolume: document.getElementById('focusMusicVolume'),
    focusMusicVolumeValue: document.getElementById('focusMusicVolumeValue'),

    // Multi-screen & Popover 1: Live Tasks
    pipTimerBtn: document.getElementById('pipTimerBtn'),
    liveTasksBtn: document.getElementById('liveTasksBtn'),
    liveTasksPopover: document.getElementById('liveTasksPopover'),
    closeLiveTasksPopover: document.getElementById('closeLiveTasksPopover'),
    liveTasksSummary: document.getElementById('liveTasksSummary'),
    liveAddTaskForm: document.getElementById('liveAddTaskForm'),
    liveNewTaskInput: document.getElementById('liveNewTaskInput'),
    liveNewTaskEst: document.getElementById('liveNewTaskEst'),
    liveNewTaskDue: document.getElementById('liveNewTaskDue'),
    liveNewTaskNoteBtn: document.getElementById('liveNewTaskNoteBtn'),
    liveNewTaskNoteWrap: document.getElementById('liveNewTaskNoteWrap'),
    liveNewTaskNoteInput: document.getElementById('liveNewTaskNoteInput'),
    liveTaskList: document.getElementById('liveTaskList'),
    liveEmptyTasksState: document.getElementById('liveEmptyTasksState'),

    // Popover 2: Live Timer Controls (Interval, Add Time, Snooze)
    intervalsSettingsBtn: document.getElementById('intervalsSettingsBtn'),
    intervalsPopover: document.getElementById('intervalsPopover'),
    closeIntervalsPopover: document.getElementById('closeIntervalsPopover'),
    liveTimeIntHours: document.getElementById('liveTimeIntHours'),
    liveTimeIntMinutes: document.getElementById('liveTimeIntMinutes'),
    liveTimeIntSeconds: document.getElementById('liveTimeIntSeconds'),
    saveLiveIntervalsBtn: document.getElementById('saveLiveIntervalsBtn'),
    addTimeHours: document.getElementById('addTimeHours'),
    addTimeMinutes: document.getElementById('addTimeMinutes'),
    addTimeSeconds: document.getElementById('addTimeSeconds'),
    applyAddTimeBtn: document.getElementById('applyAddTimeBtn'),
    applyReduceTimeBtn: document.getElementById('applyReduceTimeBtn'),
    adjustModeDurationBtn: document.getElementById('adjustModeDurationBtn'),
    adjustModeClockBtn: document.getElementById('adjustModeClockBtn'),
    adjustDurationPanel: document.getElementById('adjustDurationPanel'),
    adjustClockPanel: document.getElementById('adjustClockPanel'),
    adjustEndClockInput: document.getElementById('adjustEndClockInput'),
    adjustEndClockBtn: document.getElementById('adjustEndClockBtn'),
    adjustEndClockDisplay: document.getElementById('adjustEndClockDisplay'),
    adjustEndDateInput: document.getElementById('adjustEndDateInput'),
    adjustEndDateBtn: document.getElementById('adjustEndDateBtn'),
    adjustEndDateDisplay: document.getElementById('adjustEndDateDisplay'),
    applyAdjustClockBtn: document.getElementById('applyAdjustClockBtn'),
    snoozeCountInput: document.getElementById('snoozeCountInput'),
    remainingAnnouncementsHint: document.getElementById('remainingAnnouncementsHint'),
    applySnoozeBtn: document.getElementById('applySnoozeBtn'),
    unsnoozeAllBtn: document.getElementById('unsnoozeAllBtn'),
    snoozeStatusText: document.getElementById('snoozeStatusText'),

    // Popover 3: Voice Settings (Single Natural Female Voice: Ava)
    voiceSettingsBtn: document.getElementById('voiceSettingsBtn'),
    voiceSettingsPopover: document.getElementById('voiceSettingsPopover'),
    closeVoiceSettings: document.getElementById('closeVoiceSettings'),
    userNameInput: document.getElementById('userNameInput'),
    voiceSelect: document.getElementById('voiceSelect'),
    voiceRate: document.getElementById('voiceRate'),
    voiceRateValue: document.getElementById('voiceRateValue'),
    voicePitch: document.getElementById('voicePitch'),
    voicePitchValue: document.getElementById('voicePitchValue'),
    micSensitivity: document.getElementById('micSensitivity'),
    micSensitivityValue: document.getElementById('micSensitivityValue'),
    micDeviceSelect: document.getElementById('micDeviceSelect'),
    osVoiceStatusBadge: document.getElementById('osVoiceStatusBadge'),
    osVoiceDebugLine: document.getElementById('osVoiceDebugLine'),
    chimesEnabled: document.getElementById('chimesEnabled'),
    annTargetTotalBtn: document.getElementById('annTargetTotalBtn'),
    annTargetDeadlineBtn: document.getElementById('annTargetDeadlineBtn'),
    annIncRemaining: document.getElementById('annIncRemaining'),
    annIncElapsed: document.getElementById('annIncElapsed'),
    annIncCurrentTask: document.getElementById('annIncCurrentTask'),
    annIncTaskCount: document.getElementById('annIncTaskCount'),
    annIncDeadline: document.getElementById('annIncDeadline'),
    annIncClockTime: document.getElementById('annIncClockTime'),
    whisperSttToggle: document.getElementById('whisperSttToggle'),
    whisperSttStatus: document.getElementById('whisperSttStatus'),
    pauseAnnounceIntervalMin: document.getElementById('pauseAnnounceIntervalMin'),
    testVoiceBtn: document.getElementById('testVoiceBtn'),
    ttsEngineBadge: document.getElementById('ttsEngineBadge'),
    geminiApiKeyInput: document.getElementById('geminiApiKeyInput'),
    saveAiKeyBtn: document.getElementById('saveAiKeyBtn'),
    aiBrainBadge: document.getElementById('aiBrainBadge'),
    aiQuotaBox: document.getElementById('aiQuotaBox'),
    geminiQuotaText: document.getElementById('geminiQuotaText'),
    mistralQuotaText: document.getElementById('mistralQuotaText'),
    quotaResetText: document.getElementById('quotaResetText'),

    announcementToast: document.getElementById('announcementToast'),
    toastIcon: document.getElementById('toastIcon'),
    toastText: document.getElementById('toastText'),

    // Views
    step1View: document.getElementById('step1View'),
    step2View: document.getElementById('step2View'),
    focusView: document.getElementById('focusView'),

    // Step 1
    endTimeValue: document.getElementById('endTimeValue'),
    endTimeTz: document.getElementById('endTimeTz'),
    totalHoursInput: document.getElementById('totalHoursInput'),
    totalMinutesInput: document.getElementById('totalMinutesInput'),
    totalSecondsInput: document.getElementById('totalSecondsInput'),
    targetEndClockInput: document.getElementById('targetEndClockInput'),
    targetEndDateInput: document.getElementById('targetEndDateInput'),
    targetEndDateBtn: document.getElementById('targetEndDateBtn'),
    targetEndDateDisplay: document.getElementById('targetEndDateDisplay'),
    timeIntHoursInput: document.getElementById('timeIntHoursInput'),
    timeIntMinutesInput: document.getElementById('timeIntMinutesInput'),
    timeIntSecondsInput: document.getElementById('timeIntSecondsInput'),
    announceModeSelect: document.getElementById('announceModeSelect'),
    milestoneCuesToggle: document.getElementById('milestoneCuesToggle'),
    carriedOverNote: document.getElementById('carriedOverNote'),
    quickStartTimerBtn: document.getElementById('quickStartTimerBtn'),
    goToTasksBtn: document.getElementById('goToTasksBtn'),

    // Step 2
    step1Breadcrumb: document.getElementById('step1Breadcrumb'),
    timerRecapText: document.getElementById('timerRecapText'),
    backToTimerBtn: document.getElementById('backToTimerBtn'),
    backStepBtn: document.getElementById('backStepBtn'),
    addTaskForm: document.getElementById('addTaskForm'),
    newTaskInput: document.getElementById('newTaskInput'),
    newTaskEstInput: document.getElementById('newTaskEstInput'),
    newTaskDueInput: document.getElementById('newTaskDueInput'),
    newTaskDueDateInput: document.getElementById('newTaskDueDateInput'),
    newTaskDueDateBtn: document.getElementById('newTaskDueDateBtn'),
    newTaskDueDateDisplay: document.getElementById('newTaskDueDateDisplay'),
    newTaskNoteBtn: document.getElementById('newTaskNoteBtn'),
    newTaskNoteWrap: document.getElementById('newTaskNoteWrap'),
    newTaskNoteInput: document.getElementById('newTaskNoteInput'),
    taskPlanBar: document.getElementById('taskPlanBar'),
    taskPlanText: document.getElementById('taskPlanText'),
    taskPlanClockBar: document.getElementById('taskPlanClockBar'),
    taskConflictStrip: document.getElementById('taskConflictStrip'),
    taskPlanCalendar: document.getElementById('taskPlanCalendar'),
    planViewBarBtn: document.getElementById('planViewBarBtn'),
    planViewCalBtn: document.getElementById('planViewCalBtn'),
    scheduleHoverCard: document.getElementById('scheduleHoverCard'),
    step2TimelineBar: document.getElementById('step2TimelineBar'),
    matchTimerToTasksBtn: document.getElementById('matchTimerToTasksBtn'),
    taskList: document.getElementById('taskList'),
    taskCountMeta: document.getElementById('taskCountMeta'),
    emptyTasksState: document.getElementById('emptyTasksState'),
    clearCompletedBtn: document.getElementById('clearCompletedBtn'),
    startTimerBtn: document.getElementById('startTimerBtn'),

    // Step 3: Full-Screen Focus View
    statusBadge: document.getElementById('statusBadge'),
    focusEndTimeLabel: document.getElementById('focusEndTimeLabel'),
    focusEndTimeValue: document.getElementById('focusEndTimeValue'),
    focusEndTimeTz: document.getElementById('focusEndTimeTz'),
    focusSnoozeBadge: document.getElementById('focusSnoozeBadge'),
    remainingDisplay: document.getElementById('remainingDisplay'),
    elapsedDisplay: document.getElementById('elapsedDisplay'),
    progressPctDisplay: document.getElementById('progressPctDisplay'),
    nextUpdateDisplay: document.getElementById('nextUpdateDisplay'),
    progressBar: document.getElementById('progressBar'),
    focusProgressSegments: document.getElementById('focusProgressSegments'),
    focusTimelineLabels: document.getElementById('focusTimelineLabels'),
    activeTaskBanner: document.getElementById('activeTaskBanner'),
    activeTaskNoteBtn: document.getElementById('activeTaskNoteBtn'),
    completeCurrentTaskCheckbox: document.getElementById('completeCurrentTaskCheckbox'),
    activeTaskName: document.getElementById('activeTaskName'),
    focusTaskTimeTracker: document.getElementById('focusTaskTimeTracker'),
    focusTaskSpentText: document.getElementById('focusTaskSpentText'),
    focusTaskDueText: document.getElementById('focusTaskDueText'),
    focusTaskTrackerFill: document.getElementById('focusTaskTrackerFill'),
    focusPaceBanner: document.getElementById('focusPaceBanner'),
    focusDeadlineStrip: document.getElementById('focusDeadlineStrip'),
    focusTaskProgress: document.getElementById('focusTaskProgress'),
    focusNextTaskLine: document.getElementById('focusNextTaskLine'),
    focusAnnouncementBar: document.getElementById('focusAnnouncementBar'),
    focusAnnouncementText: document.getElementById('focusAnnouncementText'),
    pauseTimerBtn: document.getElementById('pauseTimerBtn'),
    resumeTimerBtn: document.getElementById('resumeTimerBtn'),
    endTimerBtn: document.getElementById('endTimerBtn'),
    noelTranscriptBox: document.getElementById('noelTranscriptBox'),
    noelBoxText: document.getElementById('noelBoxText'),

    // Modal 1: Voice Command 10s Confirmation
    cmdConfirmModal: document.getElementById('cmdConfirmModal'),
    cmdConfirmTitle: document.getElementById('cmdConfirmTitle'),
    cmdConfirmBody: document.getElementById('cmdConfirmBody'),
    cmdConfirmCountdownBadge: document.getElementById('cmdConfirmCountdownBadge'),
    cmdConfirmTimerFill: document.getElementById('cmdConfirmTimerFill'),
    cmdConfirmSecondsText: document.getElementById('cmdConfirmSecondsText'),
    cmdConfirmListenBar: document.getElementById('cmdConfirmListenBar'),
    cmdConfirmListenStatus: document.getElementById('cmdConfirmListenStatus'),
    cmdConfirmYesBtn: document.getElementById('cmdConfirmYesBtn'),
    cmdConfirmNoBtn: document.getElementById('cmdConfirmNoBtn'),

    // Modal 2: Voice Interval Value Prompt
    intervalVoiceModal: document.getElementById('intervalVoiceModal'),
    intervalVoiceTitle: document.getElementById('intervalVoiceTitle'),
    intervalVoiceBody: document.getElementById('intervalVoiceBody'),
    intervalVoiceCountdownBadge: document.getElementById('intervalVoiceCountdownBadge'),
    intervalVoiceTimerFill: document.getElementById('intervalVoiceTimerFill'),
    intervalVoiceSecondsText: document.getElementById('intervalVoiceSecondsText'),
    intervalVoiceListenBar: document.getElementById('intervalVoiceListenBar'),
    intervalVoiceListenStatus: document.getElementById('intervalVoiceListenStatus'),
    wizardHoursInput: document.getElementById('wizardHoursInput'),
    wizardMinutesInput: document.getElementById('wizardMinutesInput'),
    wizardSecondsInput: document.getElementById('wizardSecondsInput'),
    wizardApplyValueBtn: document.getElementById('wizardApplyValueBtn'),
    wizardCancelBtn: document.getElementById('wizardCancelBtn'),

    // Modal 3: All Tasks Completed Choice
    allDoneChoiceModal: document.getElementById('allDoneChoiceModal'),
    allDoneCountdownBadge: document.getElementById('allDoneCountdownBadge'),
    allDoneListenBar: document.getElementById('allDoneListenBar'),
    allDoneListenStatus: document.getElementById('allDoneListenStatus'),
    allDoneKeepBtn: document.getElementById('allDoneKeepBtn'),
    allDoneStopBtn: document.getElementById('allDoneStopBtn'),

    // Modal 4: Summary (3 Buttons when uncompleted)
    summaryModal: document.getElementById('summaryModal'),
    summarySubtitle: document.getElementById('summarySubtitle'),
    summaryCompletedCount: document.getElementById('summaryCompletedCount'),
    summaryRemainingCount: document.getElementById('summaryRemainingCount'),
    summaryCompletedList: document.getElementById('summaryCompletedList'),
    summaryRemainingList: document.getElementById('summaryRemainingList'),
    summaryActionsRemaining: document.getElementById('summaryActionsRemaining'),
    summaryActionsAllDone: document.getElementById('summaryActionsAllDone'),
    notEnoughTimeBtn: document.getElementById('notEnoughTimeBtn'),
    noInterestBtn: document.getElementById('noInterestBtn'),
    endHereBtn: document.getElementById('endHereBtn'),
    startFreshBtn: document.getElementById('startFreshBtn'),

    // Modal 5: Reflection Checklist (5 Questions)
    reflectionModal: document.getElementById('reflectionModal'),
    reflectionTaskCount: document.getElementById('reflectionTaskCount'),
    reflectionTaskList: document.getElementById('reflectionTaskList'),
    cueInput: document.getElementById('cueInput'),
    processInput: document.getElementById('processInput'),
    associationInput: document.getElementById('associationInput'),
    impactInput: document.getElementById('impactInput'),
    reflectionProgress: document.getElementById('reflectionProgress'),
    cancelReflectionBtn: document.getElementById('cancelReflectionBtn'),
    unlockTimerBtn: document.getElementById('unlockTimerBtn'),

    // Modal 6: History
    historyModal: document.getElementById('historyModal'),
    historyList: document.getElementById('historyList'),
    clearAllHistoryBtn: document.getElementById('clearAllHistoryBtn'),
    closeHistoryBtn: document.getElementById('closeHistoryBtn'),
  };

  // =========================================================================
  // Persistence & Duration Helpers
  // =========================================================================
  function loadState() {
    try {
      const savedTasks = JSON.parse(localStorage.getItem(STORAGE_KEYS.tasks) || '[]');
      if (Array.isArray(savedTasks)) state.tasks = savedTasks;
    } catch (_) { }

    try {
      const savedHistory = JSON.parse(localStorage.getItem(STORAGE_KEYS.history) || '[]');
      if (Array.isArray(savedHistory)) state.history = savedHistory;
    } catch (_) { }

    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.settings) || '{}');
      if (typeof saved.voiceMode === 'boolean') state.voiceMode = saved.voiceMode;
      if (typeof saved.micMode === 'boolean') state.micMode = saved.micMode;
      if (typeof saved.milestoneCues === 'boolean') state.milestoneCues = saved.milestoneCues;
      if (typeof saved.userName === 'string') state.userName = saved.userName;
      state.voiceName = 'en-US-AvaMultilingualNeural';
      if (typeof saved.voiceRate === 'number') state.voiceRate = saved.voiceRate;
      if (typeof saved.voicePitch === 'number') state.voicePitch = saved.voicePitch;
      if (typeof saved.micSensitivity === 'number') state.micSensitivity = saved.micSensitivity;
      if (typeof saved.pauseAnnounceIntervalSec === 'number') {
        state.pauseAnnounceIntervalSec = Math.max(0, Math.min(3600, saved.pauseAnnounceIntervalSec));
      }
      if (typeof saved.chimesEnabled === 'boolean') state.chimesEnabled = saved.chimesEnabled;
      if (typeof saved.useWhisperStt === 'boolean') state.useWhisperStt = saved.useWhisperStt;
      if (typeof saved.micDeviceIndex === 'number') state.micDeviceIndex = saved.micDeviceIndex;
      if (saved.timezone) state.timezone = saved.timezone;
      if (saved.announceMode) state.announceMode = saved.announceMode;
      if (typeof saved.timeIntervalSeconds === 'number' && saved.timeIntervalSeconds >= 0) {
        state.timeIntervalSeconds = saved.timeIntervalSeconds;
      }
      if (saved.announceItems && typeof saved.announceItems === 'object') {
        state.announceItems = { ...state.announceItems, ...saved.announceItems };
      }
      if (saved.musicPreset && ['calm_flow', 'deep_focus', 'peak_gamma'].includes(saved.musicPreset)) {
        state.musicPreset = saved.musicPreset;
      }
      if (typeof saved.musicVolume === 'number') {
        state.musicVolume = Math.max(5, Math.min(100, saved.musicVolume));
      }
      if (saved.announceTarget === 'total' || saved.announceTarget === 'deadline') {
        state.announceTarget = saved.announceTarget;
      }
      if (saved.planViewMode === 'bar' || saved.planViewMode === 'calendar') {
        state.planViewMode = saved.planViewMode;
      }
      // Music is always disabled by default until explicitly enabled
      state.musicEnabled = false;
    } catch (_) { }

    try {
      state.geminiApiKey = (localStorage.getItem(STORAGE_KEYS.aiKey) || '').trim();
    } catch (_) { }
  }

  function updateAiBrainUI() {
    const active = Boolean(state.geminiApiKey || state.serverAiConfigured);
    el.aiBrainBadge.textContent = active ? 'AI Brain: Active' : 'Local Mode';
    el.aiBrainBadge.classList.toggle('ai-active', active);
    el.aiBrainBadge.classList.toggle('local-mode', !active);
  }

  function checkServerAiStatus() {
    fetch('/api/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        if (typeof data.aiConfigured === 'boolean') {
          state.serverAiConfigured = data.aiConfigured;
          updateAiBrainUI();
        }
        if (typeof data.whisperAvailable === 'boolean') {
          state.whisperAvailable = data.whisperAvailable;
          if (el.whisperSttStatus) {
            el.whisperSttStatus.textContent = data.whisperAvailable
              ? 'Ready locally (100% free offline STT)'
              : 'Install faster-whisper (free) to enable; using Browser STT';
          }
    if (el.whisperSttToggle) {
            el.whisperSttToggle.disabled = !data.whisperAvailable;
            if (!data.whisperAvailable) state.useWhisperStt = false;
            el.whisperSttToggle.checked = state.useWhisperStt;
          }
        }
        if (data.usage && el.aiQuotaBox) {
          el.aiQuotaBox.classList.remove('hidden');
          const g = data.usage.gemini || {};
          const m = data.usage.mistral || {};
          const gStatus = g.status === 'limited' ? ' (Paused, failover active)' : '';
          const mStatus = m.status === 'limited' ? ' (Paused)' : '';
          el.geminiQuotaText.textContent = `${g.requestsToday || 0} / ${g.dailyBudgetHint || 1000} today${gStatus}`;
          el.mistralQuotaText.textContent = `${m.requestsToday || 0} / ${m.dailyBudgetHint || 500} today${mStatus}`;

          const resetIso = g.cooldownUntil || m.cooldownUntil || data.nextDailyResetIso;
          if (resetIso) {
            const resetDate = new Date(resetIso);
            const resetStr = formatTimeInZone(resetDate, state.timezone, false);
            el.quotaResetText.textContent = `Next quota reset: ${resetStr} (${state.timezone})`;
          }
        }
      })
      .catch(() => { });
  }

  function loadLearnedCommands() {
    fetch('/api/learned')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && typeof data === 'object') {
          const exactIn = data.exact && typeof data.exact === 'object' ? data.exact : {};
          const exact = {};
          Object.keys(exactIn).forEach((phrase) => {
            const entry = exactIn[phrase];
            if (entry && entry.action && !isUnsafeLearnedPhrase(phrase, entry.action)) {
              exact[phrase] = entry;
            }
          });
          const templates = (Array.isArray(data.templates) ? data.templates : []).filter(
            (tpl) => tpl && !isUnsafeLearnedTemplate(tpl)
          );
          state.learned = { exact, templates };
        }
      })
      .catch(() => { });
  }

  // Quietly pre-load top Ava clips + recurring task names from session history into RAM on app open
  function prewarmTopLearnedPhrases() {
    if (!state.voiceMode) return;
    fetch('/api/tts/top')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const phrases = Array.isArray(data?.phrases) ? data.phrases : [];
        phrases.slice(0, 25).forEach((p) => prefetchSpeech(p));
      })
      .catch(() => { });

    // Also pre-warm top recurring task names from session history
    try {
      const counts = new Map();
      (state.history || []).slice(0, 20).forEach((sess) => {
        [...(sess.completedTasks || []), ...(sess.remainingTasks || [])].forEach((t) => {
          const title = typeof t === 'string' ? t : t?.title;
          if (title) counts.set(title, (counts.get(title) || 0) + 1);
        });
      });
      [...counts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .forEach(([title]) => {
          prefetchSpeech(`Your current task is ${title}.`);
          prefetchSpeech(`Have you completed ${title}?`);
        });
    } catch (_) { }
  }

  function normalizeLearnedPhrase(text) {
    return (text || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\b(\d{1,2}):00(\s*(?:AM|PM))?(?![:\d])/gi, (_, h, ap) => `${Number(h)}${ap || ''}`)
      .replace(/\b(\d{1,2}):(\d{2})(\s*(?:AM|PM))?(?![:\d])/gi, (_, h, m, ap) => `${Number(h)}, ${Number(m)}${ap || ''}`)
      .replace(/\s+/g, ' ')
      .trim();
  }

  function escapeRegexLiteral(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  const LEARNED_ALLOWED_ONE_WORD = new Set(['pause', 'resume', 'continue', 'unpause', 'freeze']);
  const LEARNED_BLOCKED_EXACT = new Set([
    'stop', 'end', 'yes', 'no', 'ok', 'okay', 'yeah', 'yep', 'yup', 'nope',
    'complete', 'done', 'current', 'timer', 'jerry', 'danny',
    'hey jerry', 'hi jerry', 'yes danny', 'yes jerry',
  ]);

  function isUnsafeLearnedPhrase(norm, action) {
    const phrase = normalizeLearnedPhrase(norm);
    if (!phrase) return true;
    const words = phrase.split(' ').filter(Boolean);
    if (!words.length) return true;
    if (LEARNED_BLOCKED_EXACT.has(phrase)) return true;
    if (words.length === 1 && !LEARNED_ALLOWED_ONE_WORD.has(phrase)) return true;
    if (/^(yes|yeah|yep|yup|ok|okay)\s+\w+$/.test(phrase)) return true;
    const uname = normalizeLearnedPhrase(state.userName || '');
    if (uname && (phrase === uname || phrase === `yes ${uname}` || phrase.startsWith(`yes ${uname} `))) {
      if (action === 'complete_current' || action === 'complete_all' || action === 'end' || words.length <= 3) {
        return true;
      }
    }
    if (action === 'end' && !/\btimer\b|\bsession\b/.test(phrase)) return true;
    if (action === 'complete_current' && words.length <= 2 && !/\b(task|done|finished|complete)\b/.test(phrase)) {
      return true;
    }
    return false;
  }

  function isUnsafeLearnedTemplate(tpl) {
    if (!tpl || !tpl.pattern || !tpl.action || !tpl.slot) return true;
    const pattern = String(tpl.pattern).trim().toLowerCase();
    if (!pattern || pattern === `{${tpl.slot}}`) return true;
    const literal = pattern.replace(/\{duration\}|\{number\}|\{task\}/g, 'x').replace(/\s+/g, ' ').trim();
    const words = literal.split(' ').filter(Boolean);
    if (words.length < 2) return true;
    if (pattern === '{duration} off' || pattern.startsWith('yes danny')) return true;
    return false;
  }

  // Instant <1ms matcher for exact learned phrases AND generalized {duration}/{number}/{task} templates
  function matchLearnedCommand(transcript) {
    const norm = normalizeLearnedPhrase(transcript);
    if (!norm) return null;

    // 1. Exact learned phrase hit (<1ms)
    const exactEntry = state.learned.exact && state.learned.exact[norm];
    if (exactEntry && exactEntry.action && !isUnsafeLearnedPhrase(norm, exactEntry.action)) {
      return mapAiActionToIntent(exactEntry.action, exactEntry.params || {});
    }

    // 2. Generalized template hit (<1ms)
    const templates = state.learned.templates || [];
    for (const tpl of templates) {
      if (!tpl || !tpl.pattern || !tpl.action || !tpl.slot) continue;
      if (isUnsafeLearnedTemplate(tpl)) continue;
      const token = `{${tpl.slot}}`;
      if (!tpl.pattern.includes(token)) continue;
      const parts = tpl.pattern.split(token).map((p) => escapeRegexLiteral(p));
      const re = new RegExp(`^${parts[0]}(.+?)${parts.slice(1).join('')}$`, 'i');
      const m = norm.match(re);
      if (!m || !m[1]) continue;
      const captured = m[1].trim();
      if (!captured) continue;

      if (tpl.slot === 'duration') {
        const secs = parseSpokenDurationSeconds(captured, true);
        if (secs > 0) {
          return mapAiActionToIntent(tpl.action, { seconds: secs });
        }
      } else if (tpl.slot === 'number') {
        const num = parseInt(wordsToNumbersInText(captured).match(/\d+/)?.[0] || '', 10);
        if (num >= 1) {
          return mapAiActionToIntent(tpl.action, { count: num });
        }
      } else if (tpl.slot === 'task') {
        if (tpl.action === 'delete_task') {
          return mapAiActionToIntent('delete_task', { targetRef: captured });
        }
        if (tpl.action === 'add_task') {
          return mapAiActionToIntent('add_task', { title: captured, position: 'end' });
        }
      }
    }
    return null;
  }

  function pickReply(options) {
    return options[Math.floor(Math.random() * options.length)];
  }

  function syncOrSkippedTasks() {
    const groups = new Map();
    (state.tasks || []).forEach((t) => {
      if (t.orGroup && t.orSide) {
        if (!groups.has(t.orGroup)) groups.set(t.orGroup, []);
        groups.get(t.orGroup).push(t);
      } else {
        t.skippedByOr = false;
      }
    });
    groups.forEach((members) => {
      const hasA = members.some((m) => m.orSide === 'A');
      const hasB = members.some((m) => m.orSide === 'B');
      if (!hasA || !hasB) {
        members.forEach((m) => {
          m.orGroup = null;
          m.orSide = null;
          m.skippedByOr = false;
        });
        return;
      }
      const aDone = members.some((m) => m.orSide === 'A' && m.completed);
      const bDone = members.some((m) => m.orSide === 'B' && m.completed);
      members.forEach((m) => {
        if (m.orSide === 'A') m.skippedByOr = !m.completed && bDone;
        else if (m.orSide === 'B') m.skippedByOr = !m.completed && aDone;
      });
    });
  }

  function getOrPartners(task) {
    if (!task || !task.orGroup || !task.orSide) return [];
    return (state.tasks || []).filter(
      (t) => t.id !== task.id && t.orGroup === task.orGroup && t.orSide && t.orSide !== task.orSide
    );
  }

  function nextOrGroupName() {
    const used = new Set((state.tasks || []).map((t) => t.orGroup).filter(Boolean));
    let n = 1;
    while (used.has(`OR ${n}`)) n++;
    return `OR ${n}`;
  }

  function saveTasks() {
    syncOrSkippedTasks();
    localStorage.setItem(STORAGE_KEYS.tasks, JSON.stringify(state.tasks));
  }

  function saveHistory() {
    localStorage.setItem(STORAGE_KEYS.history, JSON.stringify(state.history));
  }

  function saveSettings() {
    localStorage.setItem(
      STORAGE_KEYS.settings,
      JSON.stringify({
        voiceMode: state.voiceMode,
        micMode: state.micMode,
        milestoneCues: state.milestoneCues,
        userName: state.userName,
        voiceName: state.voiceName,
        voiceRate: state.voiceRate,
        voicePitch: state.voicePitch,
        micSensitivity: state.micSensitivity,
        pauseAnnounceIntervalSec: state.pauseAnnounceIntervalSec,
        chimesEnabled: state.chimesEnabled,
        useWhisperStt: state.useWhisperStt,
        micDeviceIndex: state.micDeviceIndex,
        timezone: state.timezone,
        announceMode: state.announceMode,
        timeIntervalSeconds: state.timeIntervalSeconds,
        announceTarget: state.announceTarget,
        announceItems: state.announceItems,
        musicPreset: state.musicPreset,
        musicVolume: state.musicVolume,
        planViewMode: state.planViewMode,
      })
    );
    if (state.status !== 'idle') {
      saveActiveSessionSnapshot();
    }
  }

  function resetStep1DurationInputs() {
    state.totalSeconds = 0;
    setHmsInputs(el.totalHoursInput, el.totalMinutesInput, el.totalSecondsInput, 0);
    setHmsInputs(el.timeIntHoursInput, el.timeIntMinutesInput, el.timeIntSecondsInput, state.timeIntervalSeconds || 0);
    updateLiveClockAndEndTime();
  }

  function getHmsSeconds(hEl, mEl, sEl) {
    const h = Math.max(0, parseInt(hEl.value, 10) || 0);
    const m = Math.max(0, parseInt(mEl.value, 10) || 0);
    const s = Math.max(0, parseInt(sEl.value, 10) || 0);
    return h * 3600 + m * 60 + s;
  }

  function setHmsInputs(hEl, mEl, sEl, totalSec) {
    const safe = Math.max(0, Math.round(totalSec));
    const h = Math.floor(safe / 3600);
    const m = Math.floor((safe % 3600) / 60);
    const s = safe % 60;
    hEl.value = String(h).padStart(2, '0');
    mEl.value = String(m).padStart(2, '0');
    sEl.value = String(s).padStart(2, '0');
  }

  function formatHms(totalSec) {
    const safe = Math.max(0, Math.round(totalSec));
    const h = Math.floor(safe / 3600);
    const m = Math.floor((safe % 3600) / 60);
    const s = safe % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(h)}:${pad(m)}:${pad(s)}`;
  }

  // =========================================================================
  // Windows Desktop Notifications (Screen-Only Mode)
  // =========================================================================
  function requestNotificationPermissionIfNeeded() {
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => { });
    }
  }

  function sendDesktopNotification(body) {
    if (state.voiceMode || state.quietMode) return;
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      const notif = new Notification('Focus Keep', { body, silent: true });
      notif.onclick = () => {
        window.focus();
        notif.close();
      };
    } catch (_) { }
  }

  // =========================================================================
  // View Navigation & Popovers
  // =========================================================================
  function closeAllPopovers() {
    el.liveTasksPopover.classList.add('hidden');
    el.intervalsPopover.classList.add('hidden');
    el.voiceSettingsPopover.classList.add('hidden');
    if (el.focusMusicPopover) el.focusMusicPopover.classList.add('hidden');
  }

  function setView(viewName) {
    state.view = viewName;
    try {
      if (viewName === 'step2') {
        localStorage.setItem('focuskeep_step2_draft', JSON.stringify({
          totalSeconds: state.totalSeconds || 0,
          timeIntervalSeconds: state.timeIntervalSeconds || 0,
          pinnedEndClock: state.pinnedEndClock || '',
          pinnedEndEpochMs: state.pinnedEndEpochMs || 0,
        }));
      } else {
        localStorage.removeItem('focuskeep_step2_draft');
      }
    } catch (_) { }

    el.step1View.classList.toggle('hidden', viewName !== 'step1');
    el.step2View.classList.toggle('hidden', viewName !== 'step2');
    el.focusView.classList.toggle('hidden', viewName !== 'focus');

    const inFocus = viewName === 'focus';
    el.timerVoiceControls.classList.toggle('hidden', !inFocus);
    el.openHistoryBtn.classList.toggle('hidden', inFocus);

    if (!inFocus) {
      closeAllPopovers();
      stopVadMonitor();
      resetNoelSession();
      stopFocusMusic(true);
      document.title = DEFAULT_TITLE;
    }

    if (viewName === 'step1') {
      el.headerSubtitle.textContent = 'Step 1 of 2: Set your timer';
      updateCarriedOverNote();
    } else if (viewName === 'step2') {
      el.headerSubtitle.textContent = 'Step 2 of 2: Add your tasks in order';
      updateTimerRecap();
      renderTasks();
      prefetchSpeech(buildStartMessage());
      prewarmSessionTemplates();
    } else {
      el.headerSubtitle.textContent = 'Focus session in progress';
      updateSnoozeUI();
      if (state.micMode) {
        setNoelBox('Start with "Hey Jerry"', false);
        startVadMonitor();
      } else {
        stopVadMonitor();
        setNoelBox('', false);
      }
    }

    updateLiveClockAndEndTime();
  }

  function updateCarriedOverNote() {
    const remainingCount = getRemainingTasks().length;
    if (state.carriedOverMessage && remainingCount > 0) {
      el.carriedOverNote.textContent = state.carriedOverMessage;
      el.carriedOverNote.classList.remove('hidden');
    } else {
      el.carriedOverNote.classList.add('hidden');
    }
  }

  function updateTimerRecap() {
    const modeLabel =
      state.announceMode === 'remaining'
        ? 'remaining time'
        : state.announceMode === 'elapsed'
          ? 'completed time'
          : 'both times';
    let endPart = '';
    if (state.totalSeconds > 0 || state.pinnedEndEpochMs > 0) {
      const now = new Date();
      const endDate =
        state.pinnedEndEpochMs > 0
          ? new Date(state.pinnedEndEpochMs)
          : new Date(now.getTime() + state.totalSeconds * 1000);
      const endStr = formatTimeInZone(endDate, state.timezone, true);
      const sameDay = formatDateKeyInZone(now, state.timezone) === formatDateKeyInZone(endDate, state.timezone);
      endPart = ` · Ends at ${sameDay ? endStr : `${endStr} (+1 day)`}`;
    }
    el.timerRecapText.textContent = `${formatHms(state.totalSeconds)} timer${endPart} · ${modeLabel} every ${formatHms(state.timeIntervalSeconds)}`;
    updateStartTimerButtonLabel();
  }

  function updateStartTimerButtonLabel() {
    if (!el.startTimerBtn) return;
    const remainingCount = state.tasks.filter((t) => !t.completed).length;
    const timerMin = Math.round((state.totalSeconds || 0) / 60);
    const timeLabel = timerMin > 0 ? formatEstMinutes(timerMin) : state.totalSeconds > 0 ? `${state.totalSeconds}s` : '';
    if (remainingCount > 0 && timeLabel) {
      el.startTimerBtn.textContent = `Start Timer · ${remainingCount} ${remainingCount === 1 ? 'task' : 'tasks'} (${timeLabel})`;
    } else if (timeLabel) {
      el.startTimerBtn.textContent = `Start Timer · ${timeLabel}`;
    } else {
      el.startTimerBtn.textContent = 'Start Timer';
    }
  }

  function triggerPulseFeedback(node) {
    if (!node) return;
    node.classList.remove('pulse-feedback');
    void node.offsetWidth;
    node.classList.add('pulse-feedback');
  }

  // =========================================================================
  // Time & Formatting Helpers
  // =========================================================================
  function populateTimezones() {
    const zones = new Set([detectedTz, ...CURATED_TIMEZONES]);
    el.timezoneSelect.innerHTML = '';
    for (const tz of zones) {
      const opt = document.createElement('option');
      opt.value = tz;
      opt.textContent = tz === detectedTz ? `${tz} (Local)` : tz;
      el.timezoneSelect.appendChild(opt);
    }
    el.timezoneSelect.value = zones.has(state.timezone) ? state.timezone : detectedTz;
    state.timezone = el.timezoneSelect.value;
  }

  function formatTimeInZone(date, timeZone, includeSeconds = false) {
    try {
      return new Intl.DateTimeFormat('en-US', {
        timeZone,
        hour: 'numeric',
        minute: '2-digit',
        ...(includeSeconds ? { second: '2-digit' } : {}),
        hour12: true,
      }).format(date);
    } catch (_) {
      return date.toLocaleTimeString();
    }
  }

  function formatDateKeyInZone(date, timeZone) {
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(date);
    } catch (_) {
      return '';
    }
  }

  function formatClockFloor(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  }

  function formatClock(ms) {
    const totalSec = Math.max(0, Math.ceil(ms / 1000));
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  }

  function formatSpokenDuration(ms) {
    const rounded = Math.max(0, Math.round(ms / 1000));
    const hrs = Math.floor(rounded / 3600);
    const mins = Math.floor((rounded % 3600) / 60);
    const secs = rounded % 60;

    const parts = [];
    if (hrs > 0) parts.push(hrs === 1 ? '1 hour' : `${hrs} hours`);
    if (mins > 0) parts.push(mins === 1 ? '1 minute' : `${mins} minutes`);
    if (secs > 0 || parts.length === 0) parts.push(secs === 1 ? '1 second' : `${secs} seconds`);

    if (parts.length === 1) return parts[0];
    if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
    return `${parts[0]}, ${parts[1]}, and ${parts[2]}`;
  }

  function formatSpokenHoursMinutes(ms) {
    const totalSec = Math.max(0, Math.round(ms / 1000));
    if (totalSec === 0) return '0 minutes';
    const totalMins = Math.floor(totalSec / 60);
    if (totalMins === 0) return 'less than 1 minute';
    const hrs = Math.floor(totalMins / 60);
    const mins = totalMins % 60;

    const parts = [];
    if (hrs > 0) parts.push(hrs === 1 ? '1 hour' : `${hrs} hours`);
    if (mins > 0) parts.push(mins === 1 ? '1 minute' : `${mins} minutes`);

    if (parts.length === 1) return parts[0];
    return `${parts[0]} and ${parts[1]}`;
  }

  function formatJerryDuration(ms) {
    const intervalUsesSeconds = state.timeIntervalSeconds > 0 && state.timeIntervalSeconds % 60 !== 0;
    return intervalUsesSeconds ? formatSpokenDuration(ms) : formatSpokenHoursMinutes(ms);
  }

  function getProjectedEndTimeString() {
    const now = new Date();
    const remainingMs =
      state.status === 'running'
        ? Math.max(0, state.totalMs - getCurrentElapsedMs())
        : Math.max(0, state.totalMs - state.elapsedBeforePauseMs);
    const endDate = new Date(now.getTime() + remainingMs);
    return formatTimeInZone(endDate, state.timezone, true);
  }

  function saveActiveSessionSnapshot() {
    try {
      if (state.status === 'idle') {
        localStorage.removeItem(STORAGE_KEYS.session);
        return;
      }
      localStorage.setItem(
        STORAGE_KEYS.session,
        JSON.stringify({
          status: state.status,
          totalSeconds: state.totalSeconds,
          totalMs: state.totalMs,
          timeIntervalSeconds: state.timeIntervalSeconds,
          elapsedBeforePauseMs: state.elapsedBeforePauseMs,
          runStartEpochMs: state.runStartEpochMs,
          nextTimeAnnounceMs: state.nextTimeAnnounceMs,
          halfwayAnnounced: state.halfwayAnnounced,
          finalMinuteAnnounced: state.finalMinuteAnnounced,
          snoozedCount: state.snoozedCount,
          pinnedEndClock: state.pinnedEndClock,
          pinnedEndEpochMs: state.pinnedEndEpochMs,
          sessionOriginEpochMs: state.sessionOriginEpochMs,
          pausedAtEpochMs: state.pausedAtEpochMs,
          timedPauseEndMs: state.timedPauseEndMs,
          timedPauseNextAnnounceMs: state.timedPauseNextAnnounceMs,
          nextUntimedPauseAnnounceMs: state.nextUntimedPauseAnnounceMs,
          parallelTaskIds: state.parallelTaskIds,
          announcementTaskId: state.announcementTaskId,
        })
      );
    } catch (_) { }
  }

  function restoreActiveSessionIfAny() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS.session) || 'null');
      if (!raw || (raw.status !== 'running' && raw.status !== 'paused')) return false;
      const now = Date.now();
      const elapsed =
        raw.status === 'running'
          ? (raw.elapsedBeforePauseMs || 0) + Math.max(0, now - (raw.runStartEpochMs || now))
          : raw.elapsedBeforePauseMs || 0;
      if (raw.status === 'running' && elapsed >= (raw.totalMs || 0)) {
        localStorage.removeItem(STORAGE_KEYS.session);
        return false;
      }
      state.status = raw.status;
      state.totalSeconds = raw.totalSeconds || Math.round((raw.totalMs || 0) / 1000);
      state.totalMs = raw.totalMs || state.totalSeconds * 1000;
      state.timeIntervalSeconds = raw.timeIntervalSeconds || 0;
      state.elapsedBeforePauseMs = raw.elapsedBeforePauseMs || 0;
      state.runStartEpochMs = raw.runStartEpochMs || now;
      state.nextTimeAnnounceMs = raw.nextTimeAnnounceMs || 0;
      // Re-align next announcement cleanly to exact whole-minute / interval boundaries on restore,
      // and never replay an announcement that is within 3s of already having fired
      if (state.timeIntervalSeconds > 0 && state.totalMs > 0) {
        let aligned = computeNextAlignedAnnounceMs(elapsed);
        // Check if any parallel task's own timer just finished (triggers immediately at 00)
      if (Array.isArray(state.parallelTaskIds) && state.parallelTaskIds.length) {
        const activeMain = getCurrentActiveTask();
        const nowCheck = Date.now();
        state.parallelTaskIds.forEach((pid) => {
          const pt = state.tasks.find((x) => x.id === pid && !x.completed);
          if (pt && (!activeMain || pt.id !== activeMain.id) && pt.estMinutes > 0 && pt.startedAtEpochMs > 0 && !pt.parallelDoneAnnounced) {
            if (nowCheck >= pt.startedAtEpochMs + pt.estMinutes * 60000) {
              pt.parallelDoneAnnounced = true;
              saveTasks();
              announce(`${pt.title}'s ${pt.estMinutes}-minute timer is up.`, { interrupt: true, icon: '🔔' });
            }
          }
        });
      }

      const stepMs = state.timeIntervalSeconds * 1000;
        if (aligned <= elapsed + 3000 && aligned + stepMs < state.totalMs) {
          aligned += stepMs;
        }
        state.nextTimeAnnounceMs = aligned;
      }
      state.halfwayAnnounced = Boolean(raw.halfwayAnnounced) || elapsed >= state.totalMs / 2;
      state.finalMinuteAnnounced = Boolean(raw.finalMinuteAnnounced) || state.totalMs - elapsed <= 60000;
      state.snoozedCount = raw.snoozedCount || 0;
      state.pinnedEndClock = raw.pinnedEndClock || '';
      state.pinnedEndEpochMs = raw.pinnedEndEpochMs || 0;
      state.sessionOriginEpochMs = raw.sessionOriginEpochMs || (now - elapsed);
      state.pausedAtEpochMs = raw.pausedAtEpochMs || (raw.status === 'paused' ? now : 0);
    state.timedPauseEndMs = raw.timedPauseEndMs || 0;
    state.timedPauseNextAnnounceMs = raw.timedPauseNextAnnounceMs || 0;
    state.nextUntimedPauseAnnounceMs = raw.nextUntimedPauseAnnounceMs || 0;
      state.parallelTaskIds = Array.isArray(raw.parallelTaskIds) ? raw.parallelTaskIds : [];
      state.announcementTaskId = raw.announcementTaskId || null;

      setView('focus');
      try { updateFocusUI(); } catch (_) { }
      try { updateFocusTaskCard(); } catch (_) { }
      try { renderLiveTaskList(); } catch (_) { }
      try { renderParallelStrip(); } catch (_) { }
      if (state.status === 'running') {
        try { startTimerLoop(); } catch (_) { }
        try { startAudioKeepAlive(); } catch (_) { }
        try { requestWakeLock(); } catch (_) { }
        try { prefetchUpcomingFocusAnnouncements(); } catch (_) { }
      } else if (state.status === 'paused' && isClockBasedSession()) {
        if (state.pauseTickerHandle) {
          clearInterval(state.pauseTickerHandle);
          state.pauseTickerHandle = null;
        }
        state.pauseTickerHandle = setInterval(() => {
          if (state.status !== 'paused') {
            clearInterval(state.pauseTickerHandle);
            state.pauseTickerHandle = null;
            return;
          }
          _lastFocusTimelineKey = '';
          try { updateFocusPaceUI(state.elapsedBeforePauseMs); } catch (_) { }
        }, 1000);
      }
      if (state.status === 'paused' && state.timedPauseEndMs > Date.now() + 500) {
        try { startTimedPauseTicker(); } catch (_) { }
      }
      try { showToast('Restored your active focus session!', '🔄'); } catch (_) { }
      return true;
    } catch (_) {
      return false;
    }
  }

  function pickSuggestedInterval(totalSec) {
    const total = Math.max(0, Math.round(totalSec || 0));
    if (total <= 1) return 1;
    let suggested = 60;
    if (total >= 5400) suggested = 900; // 15m for 1.5h+
    else if (total >= 2700) suggested = 600; // 10m for 45m+
    else if (total >= 900) suggested = 300; // 5m for 15m+
    else if (total >= 300) suggested = 120; // 2m for 5m+
    else if (total >= 120) suggested = 60;
    else suggested = Math.max(10, Math.floor(total / 2));
    if (suggested >= total) suggested = Math.max(10, Math.floor(total / 2));
    if (suggested >= total) suggested = Math.max(1, total - 1);
    return suggested;
  }

  function suggestDefaultIntervalIfZero(totalSec) {
    if (!totalSec || totalSec <= 0) return;
    const curInt = getHmsSeconds(el.timeIntHoursInput, el.timeIntMinutesInput, el.timeIntSecondsInput);
    if (curInt > 0) {
      if (curInt >= totalSec) {
        setHmsInputs(el.timeIntHoursInput, el.timeIntMinutesInput, el.timeIntSecondsInput, pickSuggestedInterval(totalSec));
      }
      return;
    }
    setHmsInputs(el.timeIntHoursInput, el.timeIntMinutesInput, el.timeIntSecondsInput, pickSuggestedInterval(totalSec));
  }

  function formatExactCountdown(diffMs) {
    const totalSec = Math.max(0, Math.ceil(diffMs / 1000));
    if (totalSec === 0) return 'now';
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    if (hrs > 0) return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
    if (mins > 0) return `${mins}m ${String(secs).padStart(2, '0')}s`;
    return `${secs}s`;
  }

  function updateLiveClockAndEndTime(nowOverrideMs) {
    const now = new Date(nowOverrideMs || Date.now());
    const nowStr = formatTimeInZone(now, state.timezone, true);
    el.liveClock.textContent = nowStr;
    if (el.focusTimelineLabels) {
      const nowTimeEl = el.focusTimelineLabels.querySelector('.hcal-now-time');
      if (nowTimeEl) {
        nowTimeEl.textContent = isClockBasedSession() ? nowStr : formatClock(getCurrentElapsedMs());
      }
      const nextDlPillEl = document.querySelector('.hcal-next-dl-pill[data-due-ms]');
      if (nextDlPillEl) {
        const dueMsLive = Number(nextDlPillEl.getAttribute('data-due-ms') || 0);
        const diffMs = dueMsLive - now.getTime();
        if (diffMs > 0) {
          const strongEl = nextDlPillEl.querySelector('strong');
          if (strongEl) strongEl.textContent = `in ${formatExactCountdown(diffMs)}`;
          nextDlPillEl.classList.toggle('urgent', diffMs <= 10 * 60000);
        } else {
          _lastFocusTimelineKey = '';
        }
      }
    }
    el.endTimeTz.textContent = state.timezone;
    el.focusEndTimeTz.textContent = state.timezone;

    // If user pinned a clock deadline ("Or End At"), continuously keep Total Timer locked to that exact clock time!
    if (state.status === 'idle' && state.pinnedEndEpochMs > 0) {
      const diffSec = Math.max(0, Math.round((state.pinnedEndEpochMs - now.getTime()) / 1000));
      setHmsInputs(el.totalHoursInput, el.totalMinutesInput, el.totalSecondsInput, diffSec);
      state.totalSeconds = diffSec;
      if (state.view === 'step2') {
        updateStep2PlanBar();
      }
    }

    const previewSec = getHmsSeconds(el.totalHoursInput, el.totalMinutesInput, el.totalSecondsInput);
    const previewMs = previewSec > 0 ? previewSec * 1000 : 0;
    if (previewMs > 0) {
      const endDate = state.pinnedEndEpochMs > 0 && state.status === 'idle'
        ? new Date(state.pinnedEndEpochMs)
        : new Date(now.getTime() + previewMs);
      const endStr = formatTimeInZone(endDate, state.timezone, true);
      el.endTimeValue.textContent = formatEndTimeWithDate(now, endDate, endStr);
    } else {
      el.endTimeValue.textContent = '--:--:-- --';
    }

    if (state.status === 'idle' && state.view === 'step2') {
      updateTimerRecap();
    }

    if (state.status === 'running' || state.status === 'paused') {
      const isPinned = state.pinnedEndEpochMs > 0;
      const remainingMs = isPinned
        ? Math.max(0, state.pinnedEndEpochMs - now.getTime())
        : state.status === 'running'
          ? Math.max(0, state.totalMs - getCurrentElapsedMs())
          : Math.max(0, state.totalMs - state.elapsedBeforePauseMs);
      el.focusEndTimeLabel.textContent = (!isPinned && state.status === 'paused') ? 'Projected end' : 'Ends at';
      const endDate = isPinned ? new Date(state.pinnedEndEpochMs) : new Date(now.getTime() + remainingMs);
      if (state.status === 'paused' && isPinned && el.countdownDisplay) {
        el.countdownDisplay.textContent = formatClock(remainingMs);
      }
      const endStr = formatTimeInZone(endDate, state.timezone, true);
      el.focusEndTimeValue.textContent = formatEndTimeWithDate(now, endDate, endStr);
    }
  }

  function getLocalDateKey(dateObj) {
    const d = dateObj instanceof Date ? dateObj : new Date(dateObj);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function parseLocalDateKey(key) {
    const m = String(key || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    return new Date(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10), 0, 0, 0, 0);
  }

  function formatEndDatePillLabel(dateKey) {
    const now = new Date();
    const todayKey = getLocalDateKey(now);
    const tom = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const tomKey = getLocalDateKey(tom);
    if (!dateKey || dateKey === todayKey) return 'Today';
    if (dateKey === tomKey) return 'Tomorrow';
    const d = parseLocalDateKey(dateKey);
    if (!d) return 'Today';
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }

  function formatEndTimeWithDate(now, endDate, endStr) {
    const todayKey = formatDateKeyInZone(now, state.timezone);
    const endKey = formatDateKeyInZone(endDate, state.timezone);
    if (todayKey === endKey) return endStr;
    const tom = new Date(now.getTime() + 24 * 3600 * 1000);
    if (formatDateKeyInZone(tom, state.timezone) === endKey) {
      return `Tomorrow, ${endStr}`;
    }
    const shortDate = endDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: state.timezone });
    return `${shortDate}, ${endStr}`;
  }

  function buildTargetEpochFromDateAndClock(dateKey, hhmm, allowAutoTomorrow = true) {
    const m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    const now = new Date();
    const todayKey = getLocalDateKey(now);
    const base = parseLocalDateKey(dateKey) || new Date(now.getFullYear(), now.getMonth(), now.getDate());
    base.setHours(parseInt(m[1], 10), parseInt(m[2], 10), 0, 0);
    let resolvedKey = getLocalDateKey(base);
    if (base.getTime() <= now.getTime() + 5000) {
      if (allowAutoTomorrow && (!dateKey || dateKey === todayKey)) {
        base.setDate(base.getDate() + 1);
        resolvedKey = getLocalDateKey(base);
      } else {
        return { epochMs: null, dateKey: resolvedKey, isPast: true };
      }
    }
    return { epochMs: base.getTime(), dateKey: resolvedKey, isPast: false };
  }

  const _dateCalState = { onSelect: null, selectedKey: '', maxKey: '', viewYear: 0, viewMonth: 0, anchorEl: null };
  function closeDateCalendarPopover() {
    const pop = document.getElementById('dateCalendarPopover');
    if (pop) pop.classList.add('hidden');
    _dateCalState.onSelect = null;
    _dateCalState.maxKey = '';
    _dateCalState.anchorEl = null;
  }
  function renderDateCalendarGrid() {
    const monthLbl = document.getElementById('dateCalMonthLabel');
    const grid = document.getElementById('dateCalGrid');
    if (!monthLbl || !grid) return;
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayKey = getLocalDateKey(todayStart);
    const first = new Date(_dateCalState.viewYear, _dateCalState.viewMonth, 1);
    monthLbl.textContent = first.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    const startDow = first.getDay();
    const daysInMonth = new Date(_dateCalState.viewYear, _dateCalState.viewMonth + 1, 0).getDate();
    grid.innerHTML = '';
    for (let i = 0; i < startDow; i++) {
      const sp = document.createElement('span');
      grid.appendChild(sp);
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const cellDate = new Date(_dateCalState.viewYear, _dateCalState.viewMonth, day);
      const key = getLocalDateKey(cellDate);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'date-cal-day';
      btn.textContent = String(day);
      if (key === todayKey) btn.classList.add('is-today');
      if (key === _dateCalState.selectedKey) btn.classList.add('is-selected');
      const maxDate = _dateCalState.maxKey ? parseLocalDateKey(_dateCalState.maxKey) : null;
      if (cellDate < todayStart || (maxDate && cellDate > maxDate)) {
        btn.disabled = true;
      } else {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const cb = _dateCalState.onSelect;
          closeDateCalendarPopover();
          if (typeof cb === 'function') cb(key);
        });
      }
      grid.appendChild(btn);
    }
  }
  function openDateCalendarPopover(anchorEl, currentKey, onSelect, maxKey = '') {
    const pop = document.getElementById('dateCalendarPopover');
    if (!pop || !anchorEl) return;
    if (!pop.classList.contains('hidden') && _dateCalState.anchorEl === anchorEl) {
      closeDateCalendarPopover();
      return;
    }
    const now = new Date();
    const cur = parseLocalDateKey(currentKey) || now;
    _dateCalState.selectedKey = currentKey || getLocalDateKey(now);
    _dateCalState.maxKey = maxKey || '';
    _dateCalState.viewYear = cur.getFullYear();
    _dateCalState.viewMonth = cur.getMonth();
    _dateCalState.onSelect = onSelect;
    _dateCalState.anchorEl = anchorEl;
    renderDateCalendarGrid();
    pop.classList.remove('hidden');
    const rect = anchorEl.getBoundingClientRect();
    const popW = 248;
    const left = Math.max(8, Math.min(window.innerWidth - popW - 8, rect.right - popW));
    const top = Math.min(window.innerHeight - 290, rect.bottom + 6);
    pop.style.left = `${left}px`;
    pop.style.top = `${Math.max(8, top)}px`;
  }

  // =========================================================================
  // Strict Sequential Speech Queue (Zero Overlap + Fast Fallback + Barge-In)
  // =========================================================================
  const ttsCache = new Map();
  const ttsBufferCache = new Map();
  const ttsInFlight = new Map();
  let playbackAudioCtx = null;
  let keepAliveSource = null;

  function getPlaybackAudioCtx() {
    if (!playbackAudioCtx || playbackAudioCtx.state === 'closed') {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) playbackAudioCtx = new AC();
    }
    if (playbackAudioCtx && playbackAudioCtx.state === 'suspended') {
      playbackAudioCtx.resume().catch(() => { });
    }
    return playbackAudioCtx;
  }

  // Silent AudioContext keep-alive prevents Chrome/Edge from sleeping audio in background tabs/screens
  function startAudioKeepAlive() {
    try {
      const ctx = getPlaybackAudioCtx();
      if (!ctx || keepAliveSource) return;
      const silentBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const src = ctx.createBufferSource();
      const gain = ctx.createGain();
      gain.gain.value = 0.00001;
      src.buffer = silentBuf;
      src.loop = true;
      src.connect(gain);
      gain.connect(ctx.destination);
      src.start();
      keepAliveSource = src;
    } catch (_) { }
  }

  function stopAudioKeepAlive() {
    if (keepAliveSource) {
      try {
        keepAliveSource.stop();
        keepAliveSource.disconnect();
      } catch (_) { }
      keepAliveSource = null;
    }
  }

  async function predecodeTtsBlob(key, blob) {
    if (!blob || ttsBufferCache.has(key)) return ttsBufferCache.get(key) || null;
    try {
      const ctx = getPlaybackAudioCtx();
      if (!ctx) return null;
      const arrBuf = await blob.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arrBuf.slice(0));
      if (ttsBufferCache.size > 150) {
        const oldestKey = ttsBufferCache.keys().next().value;
        ttsBufferCache.delete(oldestKey);
      }
      ttsBufferCache.set(key, decoded);
      return decoded;
    } catch (_) {
      return null;
    }
  }

  function getTtsRateStr() {
    return `${state.voiceRate >= 0 ? '+' : ''}${state.voiceRate}%`;
  }

  function getTtsPitchStr() {
    return `${state.voicePitch >= 0 ? '+' : ''}${state.voicePitch}Hz`;
  }

  function getTtsCacheKey(text) {
    return `${state.voiceName}|${getTtsRateStr()}|${getTtsPitchStr()}|${text}`;
  }

  function fetchTtsBlob(text) {
    if (!text) return Promise.resolve(null);
    const key = getTtsCacheKey(text);
    if (ttsCache.has(key)) {
      el.ttsEngineBadge.textContent = 'Cached (Instant)';
      return Promise.resolve(ttsCache.get(key));
    }
    if (ttsInFlight.has(key)) return ttsInFlight.get(key);

    let ttsSource = 'edge-tts';
    const promise = fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        voice: state.voiceName,
        rate: getTtsRateStr(),
        pitch: getTtsPitchStr(),
      }),
    })
      .then((res) => {
        if (!res.ok) throw new Error('TTS API unavailable');
        ttsSource = res.headers.get('X-TTS-Source') || 'edge-tts';
        return res.blob();
      })
      .then((blob) => {
        if (ttsCache.size > 150) {
          const oldestKey = ttsCache.keys().next().value;
          ttsCache.delete(oldestKey);
        }
        ttsCache.set(key, blob);
        predecodeTtsBlob(key, blob);
        el.ttsEngineBadge.textContent = ttsSource.includes('cache') ? 'Cached (Instant)' : 'Neural TTS';
        return blob;
      })
      .catch(() => null)
      .finally(() => {
        ttsInFlight.delete(key);
      });

    ttsInFlight.set(key, promise);
    return promise;
  }

  function fetchTtsBlobWithTimeout(text, timeoutMs = DYNAMIC_TTS_TIMEOUT_MS) {
    const key = getTtsCacheKey(text);
    if (ttsCache.has(key)) return Promise.resolve(ttsCache.get(key));

    return Promise.race([
      fetchTtsBlob(text),
      new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]);
  }

  // Polite 1-at-a-time background prefetch queue (never clogs Chrome's 6-connection limit!)
  const prefetchQueue = [];
  let prefetchWorkerRunning = false;

  function prefetchSpeech(text) {
    if ((!state.voiceMode && !state.quietMode) || !text) return;
    text = normalizeTextForSpeech(text);
    const key = getTtsCacheKey(text);
    if (ttsCache.has(key) || ttsInFlight.has(key) || prefetchQueue.includes(text)) return;
    prefetchQueue.push(text);
    runPrefetchQueue();
  }

  async function runPrefetchQueue() {
    if (prefetchWorkerRunning) return;
    prefetchWorkerRunning = true;
    try {
      while (prefetchQueue.length > 0 && (state.voiceMode || state.quietMode)) {
        // Yield to any live speech request so live responses are always instant
        if (state.isSpeaking || state.speechQueue.length > 0) {
          await new Promise((r) => setTimeout(r, 250));
          continue;
        }
        const nextText = prefetchQueue.shift();
        if (!nextText) continue;
        const key = getTtsCacheKey(nextText);
        if (!ttsCache.has(key) && !ttsInFlight.has(key)) {
          await fetchTtsBlob(nextText);
        }
      }
    } finally {
      prefetchWorkerRunning = false;
    }
  }

  const activeDuckReasons = new Set();

  function setSystemAudioDucked(active, reason = 'listening') {
    if (active) {
      activeDuckReasons.add(reason);
    } else {
      activeDuckReasons.delete(reason);
    }
    setFocusMusicDucked(activeDuckReasons.size > 0);
    fetch('/api/audio/duck', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: Boolean(active), reason }),
    }).catch(() => { });
  }

  window.addEventListener('beforeunload', () => {
    try {
      if (navigator.sendBeacon) {
        navigator.sendBeacon('/api/audio/duck', JSON.stringify({ active: false, reason: 'listening' }));
        navigator.sendBeacon('/api/tts/stop', '{}');
      }
    } catch (_) { }
  });

  async function playViaServerSpeaker(text, onStart) {
    const controller = new AbortController();
    let cancelled = false;
    let timedOut = false;
    let safetyTimer = setTimeout(() => {
      timedOut = true;
      try {
        controller.abort();
      } catch (_) { }
      fetch('/api/tts/stop', { method: 'POST' }).catch(() => { });
    }, 45000);
    state.activeSpeechCancel = () => {
      cancelled = true;
      clearTimeout(safetyTimer);
      try {
        controller.abort();
      } catch (_) { }
      fetch('/api/tts/stop', { method: 'POST' }).catch(() => { });
    };

    const rate = `${state.voiceRate >= 0 ? '+' : ''}${state.voiceRate}%`;
    const pitch = `${state.voicePitch >= 0 ? '+' : ''}${state.voicePitch}Hz`;
    const reqBody = JSON.stringify({
      text,
      voice: state.voiceName || 'en-US-AvaMultilingualNeural',
      rate,
      pitch,
    });

    try {
      // Step 1: Synthesize & cache MP3 on disk BEFORE showing on-screen text
      const prepRes = await fetch('/api/tts/prepare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: reqBody,
        signal: controller.signal,
      });
      if (cancelled || timedOut) return { usedServer: true, completed: false };
      if (!prepRes.ok) return { usedServer: false, completed: false };

      // Step 2: Audio is now ready on disk — show text & start speaker playback together!
      if (typeof onStart === 'function') onStart();
      clearTimeout(safetyTimer);
      safetyTimer = setTimeout(() => {
        timedOut = true;
        try {
          controller.abort();
        } catch (_) { }
        fetch('/api/tts/stop', { method: 'POST' }).catch(() => { });
      }, 45000);

      const res = await fetch('/api/tts/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: reqBody,
        signal: controller.signal,
      });
      clearTimeout(safetyTimer);
      if (!res.ok) return { usedServer: false, completed: false };
      const data = await res.json();
      if (data && data.ok) {
        el.ttsEngineBadge.textContent = data.source === 'edge-tts' ? 'Ava Neural' : 'Ava Instant';
        return { usedServer: true, completed: Boolean(data.completed) && !cancelled };
      }
      return { usedServer: false, completed: false };
    } catch (_) {
      clearTimeout(safetyTimer);
      if (cancelled || timedOut) return { usedServer: true, completed: false };
      return { usedServer: false, completed: false };
    }
  }

  function stopSpeaking({ clearQueue = false } = {}) {
    if (clearQueue) {
      state.speechGeneration++;
      while (state.speechQueue.length > 0) {
        const item = state.speechQueue.shift();
        if (item && item.resolve) item.resolve(false);
      }
    }
    if (state.activeSpeechCancel) {
      const cancelFn = state.activeSpeechCancel;
      state.activeSpeechCancel = null;
      cancelFn();
    } else {
      fetch('/api/tts/stop', { method: 'POST' }).catch(() => { });
    }
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch (_) { }
    }
    if (state.isSpeaking) {
      state.isSpeaking = false;
      state.lastSpeakEndedAt = Date.now();
    }
    activeDuckReasons.delete('speaking');
    setFocusMusicDucked(activeDuckReasons.size > 0);
  }

  function splitIntoSentences(text) {
    const clean = (text || '').trim();
    if (clean.length <= 55) return [clean];
    const parts = clean.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g);
    if (!parts || parts.length <= 1) return [clean];
    return parts.map((p) => p.trim()).filter(Boolean);
  }

  function _numToSpokenWord(n) {
    const ones = [
      'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
      'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
    ];
    const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty'];
    const v = Math.floor(Number(n));
    if (v < 0 || v >= 60 || Number.isNaN(v)) return String(n);
    if (v < 20) return ones[v];
    const t = Math.floor(v / 10);
    const o = v % 10;
    return o === 0 ? tens[t] : `${tens[t]} ${ones[o]}`;
  }

  function normalizeTextForSpeech(text) {
    return String(text || '')
      .replace(/\b(\d+)\s*h(?:rs?|ours?)?\s+(\d+)\s*m(?:ins?)?\b/gi, (_, h, m) => {
        const hn = Number(h);
        const mn = Number(m);
        return `${hn} ${hn === 1 ? 'hour' : 'hours'} and ${mn} ${mn === 1 ? 'minute' : 'minutes'}`;
      })
      .replace(/\b(\d+)\s*h(?:rs?)?\b/gi, (_, h) => {
        const hn = Number(h);
        return `${hn} ${hn === 1 ? 'hour' : 'hours'}`;
      })
      .replace(/\b(\d+)\s*m(?:ins?)?\b/gi, (_, m) => {
        const mn = Number(m);
        return `${mn} ${mn === 1 ? 'minute' : 'minutes'}`;
      })
      .replace(/\b(\d+)\s*secs?\b/gi, (_, s) => {
        const sn = Number(s);
        return `${sn} ${sn === 1 ? 'second' : 'seconds'}`;
      })
      .replace(/\b(\d{1,2}):00(\s*(?:AM|PM))?(?![:\d])/gi, (_, h, ap) => {
        const apWord = ap ? ` ${ap.trim().toLowerCase()}` : '';
        return `${_numToSpokenWord(Number(h))}${apWord}`;
      })
      .replace(/\b(\d{1,2}):(\d{2})(\s*(?:AM|PM))?(?![:\d])/gi, (_, h, m, ap) => {
        const apWord = ap ? ` ${ap.trim().toLowerCase()}` : '';
        return `${_numToSpokenWord(Number(h))} ${_numToSpokenWord(Number(m))}${apWord}`;
      })
      .replace(/\s+/g, ' ')
      .trim();
  }

  function speakText(text, { interrupt = false, fastFallbackMs = DYNAMIC_TTS_TIMEOUT_MS, onStart = null, expiresAt = 0, followup = false, forceSpeak = false } = {}) {
    if ((!state.voiceMode && !forceSpeak) || !text) {
      if (typeof onStart === 'function') onStart();
      return Promise.resolve(false);
    }

    text = normalizeTextForSpeech(text);
    const normalizedText = text.toLowerCase();
    const now = Date.now();
    if (
      (state.isSpeaking && state.currentSpeakingText === normalizedText) ||
      (normalizedText === state.lastSpokenText && now - state.lastSpokenAt < 2000)
    ) {
      if (typeof onStart === 'function') onStart();
      return Promise.resolve(false);
    }
    state.lastSpokenText = normalizedText;
    state.lastSpokenAt = now;

    if (interrupt) {
      stopSpeaking({ clearQueue: true });
    }

    // Sentence-chunked streaming for long uncached replies: play sentence 1 immediately while sentence 2+ prefetch in parallel
    const key = getTtsCacheKey(text);
    const chunks = ttsCache.has(key) ? [text] : splitIntoSentences(text);
    if (chunks.length > 1) {
      for (let i = 1; i < chunks.length; i++) {
        prefetchSpeech(chunks[i]);
      }
    }

    const gen = state.speechGeneration;
    let lastPromise = Promise.resolve(false);
    chunks.forEach((chunk, idx) => {
      lastPromise = new Promise((resolve) => {
        state.speechQueue.push({
          text: chunk,
          fastFallbackMs,
          gen,
          resolve,
          expiresAt: idx === 0 ? expiresAt : 0,
          onStart: idx === 0 ? onStart : null,
          followup: idx === chunks.length - 1 ? Boolean(followup) : false,
          forceSpeak: Boolean(forceSpeak),
        });
        processSpeechQueue();
      });
    });
    return lastPromise;
  }

  // Inject server-inlined base64 MP3 straight into RAM + AudioBuffer cache (zero second HTTP trip!)
  function injectInlineBase64Audio(text, base64Audio) {
    if (!text || !base64Audio) return;
    try {
      const bin = atob(base64Audio);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: 'audio/mpeg' });
      const key = getTtsCacheKey(text);
      ttsCache.set(key, blob);
      predecodeTtsBlob(key, blob);
      el.ttsEngineBadge.textContent = 'Ava Instant';
    } catch (_) { }
  }

  async function processSpeechQueue() {
    if (state.speechWorkerRunning) return;
    state.speechWorkerRunning = true;

    try {
      while (state.speechQueue.length > 0) {
        const item = state.speechQueue.shift();
        if (!item) continue;

        if ((!state.voiceMode && !item.forceSpeak) || item.gen !== state.speechGeneration) {
          item.resolve(false);
          continue;
        }

        // Staleness guard: never speak a time-sensitive scheduled announcement more than a few seconds late
        if (item.expiresAt && Date.now() > item.expiresAt) {
          item.resolve(false);
          continue;
        }

        state.isSpeaking = true;
        state.currentSpeakingText = String(item.text || '').trim().replace(/\s+/g, ' ').toLowerCase();
        activeDuckReasons.add('speaking');
        setFocusMusicDucked(true);
        syncServerVoiceConfig();
        // Keep wake listener active while Jerry speaks so user can say "stop" to interrupt
        if (state.micMode && state.view === 'focus' && state.noelState === 'idle' && !anyModalOpen() && !state.recognitionActive) {
          startContinuousWakeListener();
        }
        let completedNormally = true;

        try {
          // Option A: Play via local Windows server audio session (includes 550ms Bluetooth DAC wake pulse + smooth 18% YouTube ducking!)
          if (!item.forceSpeak) {
            await new Promise((r) => setTimeout(r, 120));
          }
          const serverRes = await playViaServerSpeaker(item.text, item.onStart);
          if (serverRes.usedServer) {
            completedNormally = serverRes.completed;
          } else {
            let blob = await fetchTtsBlobWithTimeout(item.text, item.fastFallbackMs);
            if (!blob && (state.voiceMode || item.forceSpeak) && item.gen === state.speechGeneration) {
              blob = await fetchTtsBlobWithTimeout(item.text, 8000);
            }
            if ((!state.voiceMode && !item.forceSpeak) || item.gen !== state.speechGeneration) {
              completedNormally = false;
            } else if (blob) {
              if (typeof item.onStart === 'function') item.onStart();
              const cacheKey = getTtsCacheKey(item.text);
              const audioBuf = ttsBufferCache.get(cacheKey) || (await predecodeTtsBlob(cacheKey, blob));
              if (audioBuf) {
                completedNormally = await playAudioBuffer(audioBuf);
              } else {
                completedNormally = await playAudioBlob(blob);
              }
            } else {
              if (typeof item.onStart === 'function') item.onStart();
              completedNormally = false;
            }
          }
        } catch (_) {
          if (typeof item.onStart === 'function') item.onStart();
          completedNormally = false;
        } finally {
          state.activeSpeechCancel = null;
          state.isSpeaking = false;
          state.currentSpeakingText = '';
          state.lastSpeakEndedAt = Date.now();
          if (state.speechQueue.length === 0) {
            activeDuckReasons.delete('speaking');
            setFocusMusicDucked(activeDuckReasons.size > 0);
            syncServerVoiceConfig();
            if (state.suppressNextFollowup) {
              state.suppressNextFollowup = false;
            } else if (item.followup) {
              setTimeout(() => {
                if (state.micMode && state.view === 'focus' && !anyModalOpen() && !state.isSpeaking && state.noelState === 'idle') {
                  enterNoelActiveListening('followup', false);
                }
              }, 350);
            }
          }
          item.resolve(completedNormally);
        }

        // Small natural pause between consecutive queued announcements
        if (state.speechQueue.length > 0 && state.voiceMode) {
          await new Promise((r) => setTimeout(r, 240));
        }
      }
    } finally {
      state.speechWorkerRunning = false;
    }
  }

  function playAudioBuffer(audioBuffer) {
    return new Promise((resolve) => {
      try {
        const ctx = getPlaybackAudioCtx();
        if (!ctx) return resolve(false);
        const source = ctx.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(ctx.destination);
        let settled = false;

        const finish = (completed) => {
          if (settled) return;
          settled = true;
          state.activeSpeechCancel = null;
          try {
            source.onended = null;
            source.stop();
            source.disconnect();
          } catch (_) { }
          resolve(completed);
        };

        state.activeSpeechCancel = () => finish(false);
        source.onended = () => finish(true);
        source.start(0);
      } catch (_) {
        resolve(false);
      }
    });
  }

  function playAudioBlob(blob) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      let settled = false;

      const finish = (completed) => {
        if (settled) return;
        settled = true;
        state.activeSpeechCancel = null;
        try {
          audio.pause();
          audio.src = '';
        } catch (_) { }
        URL.revokeObjectURL(url);
        resolve(completed);
      };

      state.activeSpeechCancel = () => finish(false);
      audio.onended = () => finish(true);
      audio.onerror = () => finish(false);
      audio.play().catch(() => finish(false));
    });
  }

  function playBrowserVoice(text) {
    return new Promise((resolve) => {
      if (!('speechSynthesis' in window)) return resolve(false);
      let settled = false;

      const finish = (completed) => {
        if (settled) return;
        settled = true;
        state.activeSpeechCancel = null;
        resolve(completed);
      };

      const utter = new SpeechSynthesisUtterance(text);
      const voices = window.speechSynthesis.getVoices();
      const isMale = (v) => /\b(david|mark|george|ryan|guy|brian|andrew|prabhat|male)\b/i.test(v.name);
      const enFemale = voices.filter((v) => /^en/i.test(v.lang) && !isMale(v));
      const preferred =
        enFemale.find((v) => /ava|aria|jenny|zira|samantha|female|google uk english female/i.test(v.name)) ||
        enFemale[0] ||
        voices.find((v) => !isMale(v));
      if (preferred) utter.voice = preferred;
      utter.rate = Math.max(0.7, Math.min(1.4, 1 + state.voiceRate / 100));

      state.activeSpeechCancel = () => {
        try {
          window.speechSynthesis.cancel();
        } catch (_) { }
        finish(false);
      };

      utter.onend = () => finish(true);
      utter.onerror = () => finish(false);
      window.speechSynthesis.speak(utter);
    });
  }

  // Subtle warm ending bell (two gentle harmonic tones with soft decay)
  function playEndingBell() {
    return new Promise((resolve) => {
      try {
        const ctx = getPlaybackAudioCtx();
        if (!ctx) return resolve();
        const now = ctx.currentTime;

        // Fundamental + soft octave overtone for a subtle, pleasant bell
        const tones = [
          { freq: 587.33, peak: 0.11, dur: 0.95 }, // D5 warm fundamental
          { freq: 1174.66, peak: 0.045, dur: 0.65 }, // D6 gentle shimmer
        ];

        tones.forEach(({ freq, peak, dur }) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now);
          gain.gain.setValueAtTime(0.0001, now);
          gain.gain.linearRampToValueAtTime(peak, now + 0.018);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now);
          osc.stop(now + dur + 0.03);
        });

        // Let the bell ring cleanly before Jerry starts speaking
        setTimeout(resolve, 700);
      } catch (_) {
        resolve();
      }
    });
  }

  function playSoftChime(kind = 'announce') {
    if (!state.chimesEnabled || state.quietMode) return;
    try {
      if (!state.chimeAudioCtx || state.chimeAudioCtx.state === 'closed') {
        state.chimeAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
      }
      const ctx = state.chimeAudioCtx;
      if (ctx.state === 'suspended') ctx.resume().catch(() => { });
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      if (kind === 'listen') {
        osc.frequency.setValueAtTime(520, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(740, ctx.currentTime + 0.1);
        gain.gain.setValueAtTime(0.06, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.2);
      } else if (kind === 'confirm') {
        osc.frequency.setValueAtTime(780, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(1040, ctx.currentTime + 0.12);
        gain.gain.setValueAtTime(0.055, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.24);
      } else if (kind === 'error') {
        osc.frequency.setValueAtTime(340, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(240, ctx.currentTime + 0.16);
        gain.gain.setValueAtTime(0.06, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.24);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.26);
      } else {
        osc.frequency.setValueAtTime(660, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.14);
        gain.gain.setValueAtTime(0.07, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.32);
      }
    } catch (_) { }
  }

  // =========================================================================
  // Announcement Message Builders (Direct, Clean, Zero Fluff)
  // =========================================================================
  function getRemainingTasks() {
    return state.tasks.filter((t) => !t.completed && !t.skippedByOr);
  }

  function getCurrentActiveTask() {
    const rem = getRemainingTasks();
    return rem.find((t) => !t.isParallelRunner) || rem[0] || null;
  }

  function getNextTaskAfterCurrent() {
    const active = getCurrentActiveTask();
    const rem = getRemainingTasks();
    return rem.find((t) => (!active || t.id !== active.id) && !t.isParallelRunner) || null;
  }

  function buildStartMessage() {
    const active = getCurrentActiveTask();
    const totalMs = state.totalSeconds * 1000;
    const remCount = getRemainingTasks().length;
    if (active) {
      const taskWord = remCount === 1 ? '1 task' : `${remCount} tasks`;
      return `Timer started for ${formatJerryDuration(totalMs)}. ${taskWord} left. Current task: ${active.title}.`;
    }
    return `Timer started for ${formatJerryDuration(totalMs)}.`;
  }

  // Direct, customizable interval announcement driven by user's selected checkboxes
  function buildTimeAnnouncementMessage(announcedElapsedMs, milestonePrefix = '') {
    const announcedRemainingMs = Math.max(0, state.totalMs - announcedElapsedMs);
    const cfg = state.announceItems || { remaining: true, elapsed: false, currentTask: false, taskCount: false, nextDeadline: false };
    const parts = [];

    if (milestonePrefix === 'final_minute') {
      parts.push('Final minute remaining.');
    } else {
      if (milestonePrefix === 'halfway') parts.push('Halfway there.');
      const refNowMs = Date.now() + Math.max(0, announcedElapsedMs - getCurrentElapsedMs());
      if (cfg.clockTime) {
        parts.push(`It's ${formatTimeInZone(new Date(refNowMs), state.timezone, false)}.`);
      }
      const nextDl =
        state.announceTarget === 'deadline'
          ? (state.tasks || [])
            .filter((t) => !t.completed && !t.skippedByOr && t.dueBy)
            .map((t) => ({ id: t.id, taskTitle: t.title, dueBy: t.dueBy, dueMs: getDueByEpochMs(t.dueBy) }))
            .filter((g) => g.dueMs && g.dueMs > refNowMs)
            .sort((a, b) => a.dueMs - b.dueMs)[0] || null
          : null;

      if (nextDl) {
        const dlRemMs = Math.max(60000, nextDl.dueMs - refNowMs);
        if (cfg.elapsed) {
          parts.push(
            `${formatJerryDuration(announcedElapsedMs)} completed, and ${formatJerryDuration(dlRemMs)} left for ${nextDl.taskTitle}.`
          );
        } else {
          parts.push(
            `${formatJerryDuration(dlRemMs)} left for ${nextDl.taskTitle}.`
          );
        }
      } else if (cfg.elapsed && cfg.remaining) {
        parts.push(`${formatJerryDuration(announcedElapsedMs)} completed, and ${formatJerryDuration(announcedRemainingMs)} remaining.`);
      } else if (cfg.elapsed) {
        parts.push(`${formatJerryDuration(announcedElapsedMs)} completed.`);
      } else if (cfg.remaining) {
        parts.push(`${formatJerryDuration(announcedRemainingMs)} remaining.`);
      }
      if (nextDl) parts._announcedDeadlineTaskId = nextDl.id;
    }

    const rem = getRemainingTasks();
    if (rem.length > 0) {
      if (cfg.taskCount) {
        parts.push(rem.length === 1 ? '1 task left.' : `${rem.length} tasks left.`);
      }
      if (cfg.currentTask && rem[0].id !== parts._announcedDeadlineTaskId) {
        parts.push(`Current task: ${rem[0].title}.`);
      }
    }

    if (cfg.nextDeadline && !parts._announcedDeadlineTaskId) {
      const refNowMs = Date.now() + Math.max(0, announcedElapsedMs - getCurrentElapsedMs());
      const nextDlItem = (state.tasks || [])
        .filter((t) => !t.completed && !t.skippedByOr && t.dueBy)
        .map((t) => ({ id: t.id, taskTitle: t.title, dueBy: t.dueBy, dueMs: getDueByEpochMs(t.dueBy) }))
        .filter((g) => g.dueMs && g.dueMs > refNowMs)
        .sort((a, b) => a.dueMs - b.dueMs)[0];
      if (nextDlItem) {
        const leftMs = Math.max(60000, nextDlItem.dueMs - refNowMs);
        parts.push(
          `Next deadline: ${nextDlItem.taskTitle}, ${formatJerryDuration(leftMs)} left.`
        );
      }
    }

    if (parts.length === 0) {
      parts.push(`${formatJerryDuration(announcedRemainingMs)} remaining.`);
    }
    return parts.join(' ');
  }

  // Numbered remaining task readout: "You have 3 tasks left. Task 1, A. Task 2, B..."
  function buildNumberedRemainingTasksMessage() {
    const rem = getRemainingTasks();
    if (rem.length === 0) {
      return 'All your tasks are completed.';
    }
    const header = rem.length === 1 ? 'You have 1 task left.' : `You have ${rem.length} tasks left.`;
    const items = rem.map((t, idx) => `Task ${idx + 1}, ${t.title}.`).join(' ');
    return `${header} ${items}`;
  }

  function prewarmPhrasesOnServer(phrases) {
    if (!state.voiceMode || !Array.isArray(phrases) || phrases.length === 0) return;
    const unique = [...new Set(phrases.map((p) => String(p || '').trim()).filter(Boolean))].slice(0, 60);
    if (unique.length === 0) return;
    const rate = `${state.voiceRate >= 0 ? '+' : ''}${state.voiceRate}%`;
    const pitch = `${state.voicePitch >= 0 ? '+' : ''}${state.voicePitch}Hz`;
    fetch('/api/tts/prewarm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phrases: unique, rate, pitch }),
    }).catch(() => { });
  }

  // Batch pre-warm exact session-specific templates (tasks, transitions, pace nudges, end summaries) on the server
  function prewarmSessionTemplates() {
    if (!state.voiceMode) return;
    const batch = [
      getWakeGreetingText(),
      buildStartMessage(),
      buildNumberedRemainingTasksMessage(),
    ];

    // Pre-warm interval wizard prompt for the current interval
    if (state.timeIntervalSeconds > 0) {
      const currentStr = formatSpokenDuration(state.timeIntervalSeconds * 1000);
      batch.push(`The time announcement interval is currently set to ${currentStr}. What would you like to set it to?`);
    }

    // Pre-warm remaining announcement count reply if timer is running
    const leftAnn = getRemainingAnnouncementsCount();
    if (leftAnn > 1) {
      batch.push(`There are ${leftAnn} announcements left in this timer.`);
    }

    const remaining = getRemainingTasks();
    if (remaining.length > 0) {
      batch.push(remaining.length === 1 ? 'You have 1 task left.' : `You have ${remaining.length} tasks left.`);
    }

    // Pre-warm exact task action prompts, confirmations, transitions & pace nudges
    remaining.slice(0, 8).forEach((t, idx) => {
      batch.push(`Have you completed ${t.title}?`);
      batch.push(`Your current task is ${t.title}.`);
      batch.push(`Do you want to delete task ${t.title}?`);
      batch.push(`Done! Deleted task ${t.title}.`);
      batch.push(`Updated time for ${t.title}.`);
      if (idx > 0) {
        batch.push(`Your next task is ${t.title}.`);
        batch.push(`Do you want to move ${t.title} to first?`);
        batch.push(`Done! Moved ${t.title}.`);
      }
      // Pre-warm the exact transition phrase when completing the current task moves to the next one
      if (idx === 1) {
        const afterCompleteCount = remaining.length - 1;
        const countPhrase = afterCompleteCount === 1 ? '1 task left.' : `${afterCompleteCount} tasks left.`;
        batch.push(`Done! ${countPhrase} Current task: ${t.title}.`);
      }
      // Pre-warm overtime nudge if task has an estimate
      if (t.estMinutes) {
        batch.push(
          `Time for ${t.title} is up. Do you want to mark it done, add 15 minutes to it, or move it after your next task?`
        );
      }
      // Pre-warm domino alert if task has both estimate and deadline
      if (t.estMinutes && t.dueBy) {
        batch.push(
          `Heads up, ${t.title} needs ${formatEstMinutes(t.estMinutes)} before ${formatDueByDisplay(t.dueBy)}. Do you want to switch to it now?`
        );
      }
    });

    // Pre-warm exact end-of-session summary messages for current task count
    const totalTasks = state.tasks.length;
    if (totalTasks > 0) {
      const doneNow = state.tasks.filter((t) => t.completed).length;
      batch.push(`Time is up! You completed ${totalTasks} of ${totalTasks} tasks.`);
      batch.push(`The timer has ended. You completed ${doneNow} of ${totalTasks} tasks.`);
      if (doneNow !== totalTasks) {
        batch.push(`Time is up! You completed ${doneNow} of ${totalTasks} tasks.`);
      }
    }

    prewarmPhrasesOnServer(batch);
  }

  function prefetchUpcomingFocusAnnouncements() {
    prefetchSpeech('5 minutes left to end your pause.');
    prefetchSpeech('1 minute left to end your pause.');
    if (!state.voiceMode || state.status === 'idle') return;
    prewarmSessionTemplates();
    // Pre-warm ALL upcoming scheduled interval announcements (up to 24) so every single one is 0ms instant
    if (state.timeIntervalSeconds > 0 && state.nextTimeAnnounceMs > 0) {
      const intervalMs = state.timeIntervalSeconds * 1000;
      let tMs = state.nextTimeAnnounceMs;
      let count = 0;
      while (tMs < state.totalMs - 1000 && count < 24) {
        const remAtTick = state.totalMs - tMs;
        let milestonePrefix = '';
        if (state.milestoneCues) {
          if (state.totalMs > 90000 && Math.abs(remAtTick - 60000) <= 5000) {
            milestonePrefix = 'final_minute';
          } else if (state.totalMs >= 60000 && Math.abs(tMs - state.totalMs / 2) <= 5000) {
            milestonePrefix = 'halfway';
          }
        }
        prefetchSpeech(buildTimeAnnouncementMessage(tMs, milestonePrefix));
        tMs += intervalMs;
        count++;
      }
    }
    // Pre-warm all remaining task names
    const remaining = getRemainingTasks();
    remaining.slice(0, 10).forEach((t, idx) => {
      if (idx === 0) {
        prefetchSpeech(`Have you completed ${t.title}?`);
        prefetchSpeech(`Your current task is ${t.title}.`);
      } else if (idx === 1) {
        prefetchSpeech(`Your next task is ${t.title}.`);
      } else {
        prefetchSpeech(t.title);
      }
    });
    if (state.milestoneCues) {
      prefetchSpeech('Halfway through your timer.');
      if (state.totalMs > 90000) {
        prefetchSpeech('One minute remaining.');
      }
    }
    prefetchSpeech(getWakeGreetingText());
    prefetchSpeech('The timer has been paused. Take your time.');
    prefetchSpeech('Got it, the timer is paused.');
    prefetchSpeech('Timer paused. Just let me know when you are ready to continue.');
    prefetchSpeech('The timer has started again. Welcome back!');
    prefetchSpeech('Alright, we are back on. The timer is running again.');
    prefetchSpeech('Timer resumed. You have got this.');
    prefetchSpeech('The timer has ended.');
    prefetchSpeech('Do you want to continue the timer?');
    prefetchSpeech('Do you want to end the timer now?');
    prefetchSpeech('Have you completed all the remaining tasks?');
    prefetchSpeech('Did you say something?');
    prefetchSpeech('Do you want to say anything?');
    prefetchSpeech('All the tasks are done and you are good to go! Would you like to continue running the timer until the end, or stop it now?');
    prefetchSpeech('Got it, continuing the timer with time updates only.');
    prefetchSpeech('Stopping the timer now.');
  }

  // =========================================================================
  // Announcements (Toast + On-Screen Focus Line + Desktop Notif + Speech Queue)
  // =========================================================================
  function showToast(message, icon = '🔔') {
    el.toastIcon.textContent = icon;
    el.toastText.textContent = message;
    el.announcementToast.classList.remove('hidden');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      el.announcementToast.classList.add('hidden');
    }, 5000);
  }

  function updateFocusAnnouncement(message) {
    if (!message) {
      el.focusAnnouncementBar.classList.add('hidden');
      return;
    }
    const timeStr = formatTimeInZone(new Date(), state.timezone, false);
    el.focusAnnouncementText.textContent = `${timeStr}: ${message}`;
    el.focusAnnouncementBar.classList.remove('hidden');
  }

  const ANNOUNCED_DEDUP_KEY = 'focuskeep_announced_msgs_v1';
  function hasAnnouncedInSession(msg) {
    try {
      const sessionKey = String(state.pinnedEndEpochMs || state.runStartEpochMs || 'idle');
      const raw = JSON.parse(localStorage.getItem(ANNOUNCED_DEDUP_KEY) || 'null');
      if (!raw || raw.sessionKey !== sessionKey || !Array.isArray(raw.msgs)) return false;
      return raw.msgs.includes(msg);
    } catch (_) {
      return false;
    }
  }
  function markAnnouncedInSession(msg) {
    try {
      const sessionKey = String(state.pinnedEndEpochMs || state.runStartEpochMs || 'idle');
      let raw = JSON.parse(localStorage.getItem(ANNOUNCED_DEDUP_KEY) || 'null');
      if (!raw || raw.sessionKey !== sessionKey || !Array.isArray(raw.msgs)) {
        raw = { sessionKey, msgs: [] };
      }
      if (!raw.msgs.includes(msg)) {
        raw.msgs.push(msg);
        if (raw.msgs.length > 200) raw.msgs.shift();
        localStorage.setItem(ANNOUNCED_DEDUP_KEY, JSON.stringify(raw));
      }
    } catch (_) {}
  }

  function announce(message, { speak = true, interrupt = false, icon = '🔔', notify = true, maxDelayMs = 0, followup = true, skipDedup = false } = {}) {
    message = message ? String(message).replace(/\s*\u2014\s*/g, ', ') : '';
    const normMsg = message ? message.trim() : '';
    if (!interrupt && !skipDedup && normMsg && hasAnnouncedInSession(normMsg)) {
      return Promise.resolve(false);
    }
    const showVisuals = () => {
      if (!interrupt && normMsg) {
        markAnnouncedInSession(normMsg);
      }
      showToast(message, icon);
      if (state.view === 'focus') {
        updateFocusAnnouncement(message);
      }
    };

    if (notify && !state.voiceMode) {
      sendDesktopNotification(message);
    }

    // Sync text display to the exact millisecond audio begins speaking!
    // In Quiet Mode, only scheduled time/pause announcements (skipDedup) speak even when Voice button shows OFF.
    const shouldSpeak = state.quietMode ? Boolean(speak && skipDedup) : Boolean(speak && state.voiceMode);
    if (shouldSpeak) {
      let visualsShown = false;
      const syncShow = () => {
        if (visualsShown) return;
        visualsShown = true;
        showVisuals();
      };
      const expiresAt = maxDelayMs > 0 ? Date.now() + maxDelayMs : 0;
      return speakText(message, { interrupt, onStart: syncShow, expiresAt, followup, forceSpeak: state.quietMode && skipDedup });
    }

    showVisuals();
    return Promise.resolve(false);
  }

  // =========================================================================
  // Live Noel Transcript Box + Background-Safe VAD + "Hey Noel" Wake Word
  // =========================================================================
  function anyModalOpen() {
    return (
      state.cmdConfirmOpen ||
      state.allDoneOpen ||
      state.intervalWizardOpen ||
      !el.summaryModal.classList.contains('hidden') ||
      !el.reflectionModal.classList.contains('hidden') ||
      !el.historyModal.classList.contains('hidden')
    );
  }

  function setNoelBox(text, isListening = false) {
    focusMusic.isListeningBoxActive = Boolean(isListening && state.micMode && state.view === 'focus');
    syncFocusMusicDucking();
    if (state.view !== 'focus') {
      el.noelTranscriptBox.classList.add('hidden');
      return;
    }
    el.noelTranscriptBox.classList.remove('hidden');
    if (!state.micMode) {
      el.noelTranscriptBox.classList.remove('listening');
      el.noelBoxText.textContent = 'Mic is OFF (click to turn on)';
      return;
    }
    el.noelTranscriptBox.classList.toggle('listening', isListening);
    el.noelBoxText.textContent = text;
  }

  function resetNoelSession() {
    clearTimeout(state.noelTimeoutHandle);
    clearTimeout(state.noelDebounceHandle);
    state.noelState = 'idle';
    focusMusic.isListeningBoxActive = false;
    syncFocusMusicDucking();
    stopVoiceRecognition();
    setSystemAudioDucked(false, 'listening');
    if (state.micMode && state.view === 'focus') {
      setNoelBox('Start with "Hey Jerry"', false);
      syncServerVoiceConfig();
      if (!anyModalOpen() && !state.osVoiceAvailable && !state.osVoiceActive) {
        setTimeout(() => {
          if (state.micMode && state.view === 'focus' && state.noelState === 'idle' && !anyModalOpen() && !state.recognitionActive) {
            startContinuousWakeListener();
          }
        }, 180);
      }
    }
  }

  // Instant Continuous Wake-Word Listener ("Hey Jerry" / "Hi Jerry" / "Jerry") + Far-Field Phonetic Matching
  const WAKE_WORD_REGEX =
    /\b(?:(?:hey|hi|hello|okay|ok|yo)\s+(?:jerry|gerry|jery|jeri|jerri|jerrie|gerri|geri|jarin|jari|jary|jerin)|(?:hey|hi|ok|okay)\s+(?:cherry|sherry|terry|kerry|gary)|(?:jerry|gerry|jery|jeri|jerri|jerrie|gerri|geri)(?:'s)?)\b[,.!?]?\s*/i;

  function collectTranscriptCandidates(event) {
    const candidates = [];
    const primaryParts = [];
    for (let i = event.resultIndex; i < event.results.length; i++) {
      primaryParts.push(event.results[i][0].transcript);
    }
    const primary = primaryParts.join(' ').trim();
    if (primary) candidates.push(primary);

    // Also inspect all alternative hypotheses of the latest segment for far-field accuracy
    const latest = event.results[event.results.length - 1];
    if (latest) {
      for (let a = 1; a < latest.length; a++) {
        const alt = (latest[a].transcript || '').trim();
        if (alt && !candidates.includes(alt)) candidates.push(alt);
      }
    }
    return candidates;
  }

  async function enableFarFieldMicGain() {
    if (state.vadStream || !state.micMode || state.view !== 'focus') return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          autoGainControl: true,
          noiseSuppression: true,
          echoCancellation: true,
        },
      });
      if (!state.micMode || state.view !== 'focus') {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      state.vadStream = stream;

      // Soft-voice Web Audio Pre-Amp (High-Pass + Compressor + Analyser) + silent keep-alive
      try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const source = ctx.createMediaStreamSource(stream);
        const highpass = ctx.createBiquadFilter();
        highpass.type = 'highpass';
        highpass.frequency.value = 85;
        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -36;
        compressor.knee.value = 24;
        compressor.ratio.value = 6;
        compressor.attack.value = 0.005;
        compressor.release.value = 0.15;
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0.6;

        source.connect(highpass);
        highpass.connect(compressor);
        compressor.connect(analyser);

        // Silent oscillator keeps background tab alive without feeding mic back to speakers
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        gain.gain.value = 0.00001;
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();

        state.vadAudioCtx = ctx;
        state.vadAnalyser = analyser;

        const dataArr = new Uint8Array(analyser.fftSize);
        clearInterval(state.micMeterIntervalId);
        state.micMeterIntervalId = setInterval(() => {
          if (!state.vadAnalyser || !state.micMode || state.view !== 'focus') return;
          state.vadAnalyser.getByteTimeDomainData(dataArr);
          let sumSq = 0;
          for (let i = 0; i < dataArr.length; i++) {
            const v = (dataArr[i] - 128) / 128;
            sumSq += v * v;
          }
          const rms = Math.sqrt(sumSq / dataArr.length);
          // Sensitivity 1..10 maps threshold from 0.032 (strict) down to 0.006 (ultra-soft voice!)
          const sens = Math.max(1, Math.min(10, state.micSensitivity || 5));
          const voiceThreshold = 0.035 - sens * 0.0029;
          const normLevel = Math.min(1, rms / 0.08);
          state.liveMicLevel = normLevel;
          if (rms > voiceThreshold && !state.isSpeaking) {
            state.lastVoiceActivityAt = Date.now();
          }
          if (el.noelTranscriptBox) {
            el.noelTranscriptBox.style.setProperty('--mic-level', normLevel.toFixed(2));
          }
        }, 75);
      } catch (_) { }
    } catch (_) { }
  }

  function updateOsVoiceBadge() {
    if (!el.osVoiceStatusBadge) return;
    if (state.osVoiceActive) {
      el.osVoiceStatusBadge.textContent = 'Active (Any Screen)';
      el.osVoiceStatusBadge.classList.add('ai-active');
      el.osVoiceStatusBadge.classList.remove('local-mode');
    } else if (state.osVoiceAvailable) {
      el.osVoiceStatusBadge.textContent = 'Ready (Any Screen)';
      el.osVoiceStatusBadge.classList.add('ai-active');
      el.osVoiceStatusBadge.classList.remove('local-mode');
    } else {
      el.osVoiceStatusBadge.textContent = 'Browser Fallback';
      el.osVoiceStatusBadge.classList.remove('ai-active');
      el.osVoiceStatusBadge.classList.add('local-mode');
    }
  }

  function loadServerMicDevices() {
    fetch('/api/voice/devices')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        state.osVoiceAvailable = Boolean(data.available);
        state.osVoiceActive = Boolean(data.active);
        updateOsVoiceBadge();
        if (el.micDeviceSelect && Array.isArray(data.devices)) {
          el.micDeviceSelect.innerHTML = '<option value="-1">Windows Default Microphone</option>';
          data.devices.forEach((dev) => {
            const opt = document.createElement('option');
            opt.value = String(dev.index);
            opt.textContent = dev.isDefault ? `${dev.name} (Default)` : dev.name;
            el.micDeviceSelect.appendChild(opt);
          });
          el.micDeviceSelect.value = String(state.micDeviceIndex ?? -1);
        }
      })
      .catch(() => { });
  }

  function getVoiceIntentKey(intent) {
    if (!intent) return '';
    return typeof intent === 'string' ? intent : String(intent.type || '');
  }

  function recordVoiceCommandHandled(rawText, intent) {
    const clean = String(rawText || '').trim().replace(/\s+/g, ' ').toLowerCase();
    const now = Date.now();
    state.lastVoiceCommandText = clean;
    state.lastVoiceIntentKey = getVoiceIntentKey(intent);
    state.lastVoiceCommandAt = now;
    state.lastOsCommandKey = clean;
    state.lastOsCommandAt = now;
  }

  function wasVoiceCommandRecentlyHandled(rawText, intent, windowMs = 3500) {
    const now = Date.now();
    if (!state.lastVoiceCommandAt || now - state.lastVoiceCommandAt >= windowMs) return false;
    const clean = String(rawText || '').trim().replace(/\s+/g, ' ').toLowerCase();
    const intentKey = getVoiceIntentKey(intent);
    if (clean && clean === state.lastVoiceCommandText) return true;
    if (intentKey && intentKey === state.lastVoiceIntentKey) return true;
    return false;
  }

  function syncServerVoiceConfig() {
    const enabled = Boolean(state.micMode && state.view === 'focus' && state.status !== 'idle');
    const activeTasks = (state.tasks || []).filter((t) => !t.completed).map((t) => t.title);
    fetch('/api/voice/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enabled,
        deviceIndex: state.micDeviceIndex >= 0 ? state.micDeviceIndex : null,
        sensitivity: state.micSensitivity || 5,
        userName: state.userName || 'Danny',
        tasks: activeTasks,
        speaking: Boolean(state.isSpeaking),
        listening: state.noelState !== 'idle',
      }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && typeof data.available === 'boolean') {
          state.osVoiceAvailable = data.available;
        }
        if (data && typeof data.active === 'boolean') {
          state.osVoiceActive = data.active;
          updateOsVoiceBadge();
        }
      })
      .catch(() => { });
  }

  function connectServerVoiceEvents() {
    if (typeof EventSource === 'undefined') return;
    if (state.sseSource) {
      try {
        state.sseSource.close();
      } catch (_) { }
    }
    try {
      const es = new EventSource('/api/events');
      state.sseSource = es;

      es.onopen = () => {
        // Re-sync OS listener config whenever SSE connects or reconnects after a server restart
        syncServerVoiceConfig();
      };

      es.addEventListener('listener_status', (ev) => {
        try {
          const data = JSON.parse(ev.data || '{}');
          if (typeof data.available === 'boolean') state.osVoiceAvailable = data.available;
          if (typeof data.active === 'boolean') state.osVoiceActive = data.active;
          updateOsVoiceBadge();
          if (state.osVoiceActive && el.osVoiceDebugLine) {
            el.osVoiceDebugLine.textContent = 'Listening across all screens & monitors.';
          } else if (state.osVoiceAvailable && !state.osVoiceActive && state.micMode && state.view === 'focus') {
            syncServerVoiceConfig();
          }
        } catch (_) { }
      });

      es.addEventListener('voice_debug', (ev) => {
        try {
          const data = JSON.parse(ev.data || '{}');
          if (data.transcript && el.osVoiceDebugLine) {
            el.osVoiceDebugLine.textContent = `Last heard: "${data.transcript.slice(0, 60)}"`;
          }
          if (data.transcript && state.noelState === 'idle' && state.view === 'focus' && state.micMode) {
            setNoelBox(`Start with "Hey Jerry" (heard: "${data.transcript.slice(0, 32)}")`, false);
          }
        } catch (_) { }
      });

      es.addEventListener('wake_command', (ev) => {
        try {
          const data = JSON.parse(ev.data || '{}');
          const cmd = (data.command || '').trim();
          if (!cmd || !state.micMode || state.view !== 'focus' || state.status === 'idle' || anyModalOpen()) return;
          const intent = parseVoiceCommand(cmd) || matchLearnedCommand(cmd);
          if (wasVoiceCommandRecentlyHandled(cmd, intent, 3500)) return;
          recordVoiceCommandHandled(cmd, intent);

          setNoelBox(`Heard: "${cmd}"`, true);
          if (intent) {
            setTimeout(() => setNoelBox('Start with "Hey Jerry"', false), 1400);
            executeParsedVoiceCommand(intent);
          } else {
            handleNoelTranscriptOrAI(cmd, 'initial');
          }
        } catch (_) { }
      });

      es.addEventListener('wake_only', () => {
        if (
          !state.micMode ||
          state.view !== 'focus' ||
          state.status === 'idle' ||
          state.isSpeaking ||
          anyModalOpen() ||
          state.noelState !== 'idle' ||
          Date.now() - state.lastWakeTriggeredAt < 400 ||
          Date.now() - state.lastVoiceCommandAt < 400
        ) {
          return;
        }
        enterNoelActiveListening('initial', true);
      });
    } catch (_) { }
  }

  function startVadMonitor() {
    if (!state.micMode || state.view !== 'focus') return;
    setNoelBox('Start with "Hey Jerry"', false);
    syncServerVoiceConfig();

    // When OS-level listener (openWakeWord + Silero VAD + Whisper) is available,
    // do NOT run Chrome's idle SpeechRecognition restart loop (which repeatedly
    // opens/closes the Bluetooth mic every ~10s and causes repeated wake/mute glitches).
    if (!state.osVoiceAvailable && !state.osVoiceActive) {
      enableFarFieldMicGain();
      startContinuousWakeListener();
    } else {
      stopVoiceRecognition();
    }

    // Keep watchdog interval only for browser-fallback mode
    clearInterval(state.vadIntervalId);
    state.vadIntervalId = setInterval(() => {
      if (!state.micMode || state.view !== 'focus') return;
      if (state.osVoiceAvailable || state.osVoiceActive) return;
      const inCooldown = Date.now() - state.lastSpeakEndedAt < 850;
      if (!state.isSpeaking && !inCooldown && state.noelState === 'idle' && !anyModalOpen() && !state.recognitionActive) {
        startContinuousWakeListener();
      }
    }, 350);
  }

  function stopVadMonitor() {
    syncServerVoiceConfig();
    if (state.vadIntervalId) {
      clearInterval(state.vadIntervalId);
      state.vadIntervalId = null;
    }
    if (state.micMeterIntervalId) {
      clearInterval(state.micMeterIntervalId);
      state.micMeterIntervalId = null;
    }
    state.vadAnalyser = null;
    state.liveMicLevel = 0;
    if (state.vadStream) {
      state.vadStream.getTracks().forEach((t) => t.stop());
      state.vadStream = null;
    }
    if (state.vadAudioCtx) {
      state.vadAudioCtx.close().catch(() => { });
      state.vadAudioCtx = null;
    }
    stopVoiceRecognition();
    el.noelTranscriptBox.classList.add('hidden');
  }

  // JARVIS Adaptive Patience: instant for short commands, patient for task names & dangling sentences!
  const DANGLING_WORD_REGEX =
    /\b(?:add|create|new|task|to|called|named|by|for|before|after|and|the|a|an|with|from|into|rename|delete|remove|move|change|set|every|update|make|it|my|this|that)\s*$/i;
  const OPEN_ENDED_START_REGEX =
    /^(?:add|create|new|delete|remove|drop|rename|edit|change|move|put|bump|extend|push|snooze|skip|set)\b/i;

  function computeSpeechPatienceMs(transcript, intent) {
    const clean = (transcript || '').trim();
    if (!clean) return 700;
    // If sentence ends on a connector/verb, user is clearly mid-thought -> brief polite wait
    if (DANGLING_WORD_REGEX.test(clean)) return 1150;
    // Crisp immediate commands (pause, resume, time left, music on/off, etc.) -> near-instant!
    if (intent && isImmediateIntent(intent)) return 180;
    // Task & parameterized commands (e.g. multi-word task names) -> snappy settle without cutting off
    if (
      (intent && typeof intent === 'object' &&
        ['add_task', 'delete_task', 'edit_task', 'move_task', 'extend_timer', 'reduce_timer', 'interval_update'].includes(intent.type)) ||
      OPEN_ENDED_START_REGEX.test(clean)
    ) {
      return 750;
    }
    // General natural speech / AI queries -> fast settle
    return 420;
  }

  function schedulePatientCommit(delayMs, callback) {
    clearTimeout(state.noelDebounceHandle);
    let extensions = 0;
    const attemptCommit = () => {
      // Allow at most 1 brief 280ms grace extension if the user is actively mid-word (prevents room-noise stalls!)
      if (extensions < 1 && Date.now() - state.lastVoiceActivityAt < 250) {
        extensions += 1;
        state.noelDebounceHandle = setTimeout(attemptCommit, 280);
        return;
      }
      callback();
    };
    state.noelDebounceHandle = setTimeout(attemptCommit, delayMs);
  }

  function startContinuousWakeListener() {
    if (state.noelState !== 'idle' || anyModalOpen() || !state.micMode || state.view !== 'focus') return;
    if (!state.isSpeaking && Date.now() - state.lastSpeakEndedAt < 850) {
      const waitMs = 850 - (Date.now() - state.lastSpeakEndedAt) + 20;
      setTimeout(() => {
        if (state.micMode && state.view === 'focus' && state.noelState === 'idle' && !anyModalOpen() && !state.isSpeaking && !state.recognitionActive) {
          startContinuousWakeListener();
        }
      }, waitMs);
      return;
    }

    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      setNoelBox('Voice commands unavailable in this browser', false);
      return;
    }

    stopVoiceRecognition();

    const recognition = new SpeechRec();
    recognition.lang = 'en-US';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 5;

    state.recognition = recognition;
    state.recognitionActive = true;

    let wokeUp = false;

    recognition.onresult = (event) => {
      if (wokeUp || anyModalOpen() || state.noelState !== 'idle') return;

      const candidates = collectTranscriptCandidates(event);
      if (candidates.length === 0) return;

      if (state.isSpeaking) {
        const saidStop = candidates.some((cand) => /\bstop\b/i.test(cand));
        if (saidStop) {
          wokeUp = true;
          state.suppressNextFollowup = true;
          stopSpeaking({ clearQueue: true });
          enterNoelActiveListening('initial', false, 3000);
        }
        return;
      }

      let matchedTranscript = '';
      let wakeMatch = null;
      for (const cand of candidates) {
        const m = cand.match(WAKE_WORD_REGEX);
        if (m) {
          matchedTranscript = cand;
          wakeMatch = m;
          break;
        }
      }
      if (!wakeMatch) {
        // Brief visual feedback so user can see the mic is alive & what Chrome heard
        const heardSample = candidates[0] ? candidates[0].slice(0, 32) : '';
        if (heardSample) {
          setNoelBox(`Start with "Hey Jerry" (heard: "${heardSample}")`, false);
        }
        return;
      }

      const afterWake = matchedTranscript.slice(wakeMatch.index + wakeMatch[0].length).trim();
      setNoelBox(afterWake ? `Listening: "${afterWake}"` : 'Listening...', true);

      const isFinal = event.results[event.results.length - 1].isFinal;

      if (afterWake) {
        const intent = parseVoiceCommand(afterWake) || matchLearnedCommand(afterWake);
        const patienceMs = computeSpeechPatienceMs(afterWake, intent);

        // Only fire immediately on unambiguous zero-parameter commands (pause, time left, etc.)
        if (intent && isImmediateIntent(intent) && isFinal) {
          wokeUp = true;
          clearTimeout(state.noelDebounceHandle);
          stopVoiceRecognition();
          if (!wasVoiceCommandRecentlyHandled(afterWake, intent, 3500)) {
            recordVoiceCommandHandled(afterWake, intent);
            setNoelBox('Start with "Hey Jerry"', false);
            executeParsedVoiceCommand(intent);
          }
        } else {
          // Fast commit: if Chrome already finalized the sentence (and it isn't dangling), execute in 140ms!
          const effectiveDelay = isFinal && !DANGLING_WORD_REGEX.test(afterWake) ? 140 : patienceMs;
          schedulePatientCommit(effectiveDelay, () => {
            if (!wokeUp && state.noelState === 'idle') {
              wokeUp = true;
              stopVoiceRecognition();
              if (wasVoiceCommandRecentlyHandled(afterWake, intent, 3500)) return;
              recordVoiceCommandHandled(afterWake, intent);
              if (intent) {
                setNoelBox('Start with "Hey Jerry"', false);
                executeParsedVoiceCommand(intent);
              } else {
                handleNoelTranscriptOrAI(afterWake, 'initial');
              }
            }
          });
        }
      } else {
        clearTimeout(state.noelDebounceHandle);
        const delay = isFinal ? 20 : 140;
        state.noelDebounceHandle = setTimeout(() => {
          if (!wokeUp && state.noelState === 'idle') {
            wokeUp = true;
            stopVoiceRecognition();
            enterNoelActiveListening('initial', true);
          }
        }, delay);
      }
    };

    recognition.onerror = (e) => {
      state.recognitionActive = false;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        setNoelBox('Microphone permission needed for "Hey Jerry"', false);
      } else if (e.error === 'audio-capture') {
        setNoelBox('No microphone detected for "Hey Jerry"', false);
      } else if (e.error === 'network') {
        setNoelBox('Speech service offline (check internet / Chrome)', false);
      }
    };

    recognition.onend = () => {
      state.recognitionActive = false;
      if (!wokeUp && state.micMode && state.view === 'focus' && state.noelState === 'idle' && !anyModalOpen() && !state.isSpeaking) {
        setTimeout(() => {
          if (state.micMode && state.view === 'focus' && state.noelState === 'idle' && !anyModalOpen() && !state.isSpeaking && !state.recognitionActive) {
            startContinuousWakeListener();
          }
        }, 160);
      }
    };

    try {
      recognition.start();
    } catch (_) {
      state.recognitionActive = false;
      setTimeout(() => {
        if (!wokeUp && state.micMode && state.view === 'focus' && state.noelState === 'idle' && !anyModalOpen() && !state.isSpeaking && !state.recognitionActive) {
          startContinuousWakeListener();
        }
      }, 250);
    }
  }

  function getWakeGreetingText() {
    const name = (state.userName || '').trim();
    return name ? `Yes ${name}?` : 'Yes?';
  }

  function enterNoelActiveListening(stage, speakWakeGreeting = false, customWindowMs = null) {
    if (!state.micMode || state.view !== 'focus' || anyModalOpen()) {
      resetNoelSession();
      return;
    }

    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      resetNoelSession();
      return;
    }

    stopVoiceRecognition();
    clearTimeout(state.noelTimeoutHandle);
    clearTimeout(state.noelDebounceHandle);

    state.lastWakeTriggeredAt = Date.now();
    state.noelState = stage === 'initial' ? 'listening_initial' : 'listening_followup';
    setSystemAudioDucked(true, 'listening');
    setNoelBox('Listening...', true);

    const windowMs = customWindowMs || (stage === 'initial' ? NOEL_INITIAL_LISTEN_MS : NOEL_FOLLOWUP_LISTEN_MS);
    let heardAnySpeech = false;
    let latestTranscript = '';
    let resolved = false;

    const recognition = new SpeechRec();
    recognition.lang = 'en-US';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 5;

    state.recognition = recognition;
    state.recognitionActive = true;

    const startTimeoutWindow = () => {
      clearTimeout(state.noelTimeoutHandle);
      state.noelTimeoutHandle = setTimeout(() => {
        if (resolved) return;
        // Never kill the mic while the user is actively speaking!
        if (heardAnySpeech && Date.now() - state.lastVoiceActivityAt < 1200) {
          startTimeoutWindow();
          return;
        }
        resolved = true;
        clearTimeout(state.noelDebounceHandle);
        stopVoiceRecognition();

        if (stage === 'initial') {
          if (heardAnySpeech) {
            handleNoelTranscriptOrAI(latestTranscript, 'initial');
          } else {
            resetNoelSession();
          }
        } else if (heardAnySpeech) {
          handleNoelTranscriptOrAI(latestTranscript, 'followup');
        } else {
          resetNoelSession();
        }
      }, windowMs);
    };

    recognition.onresult = (event) => {
      if (resolved || anyModalOpen()) return;
      const candidates = collectTranscriptCandidates(event);
      if (candidates.length === 0) return;

      latestTranscript = candidates[0];
      const lower = latestTranscript.toLowerCase();
      const greetingLower = getWakeGreetingText().toLowerCase().replace(/[?]/g, '');
      if (
        state.isSpeaking &&
        (lower === 'did you say something' ||
          lower === 'do you want to say anything' ||
          lower === greetingLower ||
          lower === 'yes')
      ) {
        return;
      }

      heardAnySpeech = true;
      // Reset the hard silence cap every time new words arrive so long task names NEVER get cut off!
      startTimeoutWindow();
      setNoelBox(`Listening: "${latestTranscript}"`, true);

      const isFinal = event.results[event.results.length - 1].isFinal;
      let intent = null;
      for (const cand of candidates) {
        const parsed = parseVoiceCommand(cand) || matchLearnedCommand(cand);
        if (parsed) {
          intent = parsed;
          latestTranscript = cand;
          break;
        }
      }

      // Barge-in: immediately stop Jerry if still speaking the greeting/follow-up
      if (state.isSpeaking && latestTranscript.length >= 2) {
        stopSpeaking({ clearQueue: false });
      }

      const patienceMs = computeSpeechPatienceMs(latestTranscript, intent);

      if (intent && isImmediateIntent(intent) && isFinal) {
        resolved = true;
        clearTimeout(state.noelTimeoutHandle);
        clearTimeout(state.noelDebounceHandle);
        stopVoiceRecognition();
        state.noelState = 'idle';
        setSystemAudioDucked(false, 'listening');
        setNoelBox('Start with "Hey Jerry"', false);
        executeParsedVoiceCommand(intent);
        return;
      }

      const effectiveDelay = isFinal && !DANGLING_WORD_REGEX.test(latestTranscript) ? 140 : patienceMs;
      schedulePatientCommit(effectiveDelay, () => {
        if (resolved) return;
        resolved = true;
        clearTimeout(state.noelTimeoutHandle);
        stopVoiceRecognition();
        if (intent) {
          state.noelState = 'idle';
          setSystemAudioDucked(false, 'listening');
          setNoelBox('Start with "Hey Jerry"', false);
          playSoftChime('confirm');
          recordConversationTurn(latestTranscript, typeof intent === 'string' ? intent : intent.type);
          executeParsedVoiceCommand(intent);
        } else {
          handleNoelTranscriptOrAI(latestTranscript, stage);
        }
      });
    };

    recognition.onerror = () => {
      if (!resolved && stage === 'followup') {
        resolved = true;
        resetNoelSession();
      }
    };

    recognition.onend = () => {
      state.recognitionActive = false;
      if (resolved) return;

      if (heardAnySpeech) {
        resolved = true;
        clearTimeout(state.noelTimeoutHandle);
        handleNoelTranscriptOrAI(latestTranscript, stage);
        return;
      }

      // If recognition stopped early before timeout window, keep listening until timeout expires
      if (!resolved && state.micMode && !anyModalOpen()) {
        try {
          recognition.start();
          state.recognitionActive = true;
        } catch (_) { }
      }
    };

    const tryStartActiveRec = (retry = true) => {
      if (resolved || !state.micMode || state.view !== 'focus' || anyModalOpen()) return;
      try {
        recognition.start();
        state.recognitionActive = true;
      } catch (_) {
        state.recognitionActive = false;
        if (retry) {
          setTimeout(() => tryStartActiveRec(false), 120);
        }
      }
    };
    tryStartActiveRec(true);

    if (stage === 'initial') {
      if (speakWakeGreeting && state.voiceMode) {
        speakText(getWakeGreetingText(), { interrupt: true }).then(() => {
          if (!resolved && state.noelState === 'listening_initial') {
            startTimeoutWindow();
          }
        });
      } else {
        startTimeoutWindow();
      }
    } else {
      startTimeoutWindow();
    }
    return startTimeoutWindow;
  }

  function triggerNoelFollowUp(reason) {
    if (!state.micMode || state.view !== 'focus' || anyModalOpen()) {
      resetNoelSession();
      return;
    }

    const followUpPrompt =
      reason === 'unrecognized' ? 'Did you say something?' : 'Do you want to say anything?';

    // Start listening right away (barge-in enabled), and begin the 4-second silence countdown once Noel finishes speaking
    const startFourSecCountdown = enterNoelActiveListening('followup');
    if (state.voiceMode) {
      speakText(followUpPrompt, { interrupt: true }).then(() => {
        if (state.noelState === 'listening_followup' && typeof startFourSecCountdown === 'function') {
          startFourSecCountdown();
        }
      });
    } else if (typeof startFourSecCountdown === 'function') {
      startFourSecCountdown();
    }
  }

  // Hybrid Tier-1 Local + Tier-2 Gemini/Mistral AI Command Resolver (with Compound Actions, Memory & Smart Clarify)
  function recordConversationTurn(userText, actionSummary, assistantReply = '') {
    const entry = { user: userText, action: actionSummary };
    if (assistantReply) entry.assistant = assistantReply;
    state.conversationHistory.push(entry);
    if (state.conversationHistory.length > 4) {
      state.conversationHistory.shift();
    }
  }

  function buildLocalClarifyQuestion(transcript) {
    const t = (transcript || '').toLowerCase();
    if (/\b(add|extend|more|extra|plus|minute|minutes|hour|time)\b/.test(t)) {
      return 'Sure, how many minutes should I add?';
    }
    if (/\b(task|delete|remove|rename|edit|move|done|finish|complete)\b/.test(t)) {
      return 'Which task would you like me to update?';
    }
    return 'Did you want to pause, resume, or check your time?';
  }

  function askClarifyAndListen(transcript, question) {
    const cleanQ = String(question || '').replace(/[\u2014\u2013]/g, ', ').trim();
    if (!cleanQ) {
      resetNoelSession();
      return;
    }
    recordConversationTurn(transcript, 'clarify', cleanQ);
    setNoelBox(`Jerry: "${cleanQ}"`, true);
    // Predictive pre-warming: warm likely next replies while Ava asks the clarifying question
    prefetchSpeech('Got it.');
    prefetchSpeech('Done.');
    prefetchSpeech('Great job, marked complete.');
    prefetchSpeech('Okay, keeping it active.');
    announce(cleanQ, { interrupt: true, icon: '❓' }).finally(() => {
      if (state.micMode && state.view === 'focus' && !anyModalOpen()) {
        playSoftChime('listen');
        enterNoelActiveListening('followup', false);
      } else {
        resetNoelSession();
      }
    });
  }

  async function handleNoelTranscriptOrAI(transcript, stage) {
    // Tier 1A: Built-in instant local command parser (<1ms)
    const localIntent = parseVoiceCommand(transcript);
    if (localIntent) {
      state.noelState = 'idle';
      setNoelBox('Start with "Hey Jerry"', false);
      playSoftChime('confirm');
      recordConversationTurn(transcript, typeof localIntent === 'string' ? localIntent : localIntent.type);
      executeParsedVoiceCommand(localIntent);
      return;
    }

    // Tier 1B: Self-learned exact phrases & {duration}/{number}/{task} templates (<1ms, zero AI latency)
    const learnedIntent = matchLearnedCommand(transcript);
    if (learnedIntent) {
      state.noelState = 'idle';
      setNoelBox('Start with "Hey Jerry"', false);
      playSoftChime('confirm');
      recordConversationTurn(transcript, typeof learnedIntent === 'string' ? learnedIntent : learnedIntent.type);
      executeParsedVoiceCommand(learnedIntent);
      return;
    }

    // Tier 2: Brand-new phrasing — play instant soft listening-ack pulse (skip chime in silent followup)
    if (stage !== 'followup') {
      playSoftChime('listen');
      setNoelBox(`Thinking: "${transcript}"`, true);
    }
    const aiResult = await queryNoelAIBrain(transcript);

    // Support compound multi-action arrays as well as single action responses
    const rawActions =
      Array.isArray(aiResult?.actions) && aiResult.actions.length > 0
        ? aiResult.actions
        : aiResult && aiResult.action && aiResult.action !== 'unknown'
          ? [{ action: aiResult.action, params: aiResult.params || {} }]
          : [];

    const validActions = rawActions.filter((a) => a && a.action && a.action !== 'unknown');

    if (validActions.length > 0) {
      state.noelState = 'idle';
      setNoelBox('Start with "Hey Jerry"', false);

      if (stage === 'followup' && (validActions[0].action === 'clarify' || (validActions.length === 1 && validActions[0].action === 'chat'))) {
        resetNoelSession();
        return;
      }

      // Smart follow-up clarification: inject inline Ava audio if returned, ask, and automatically listen
      if (validActions[0].action === 'clarify' && aiResult.reply) {
        const cleanQ = String(aiResult.reply).replace(/[\u2014\u2013]/g, ', ').trim();
        if (aiResult.audioBase64) injectInlineBase64Audio(cleanQ, aiResult.audioBase64);
        askClarifyAndListen(transcript, cleanQ);
        return;
      }

      if (validActions.length === 1 && validActions[0].action === 'chat' && aiResult.reply) {
        const cleanReply = String(aiResult.reply).replace(/[\u2014\u2013]/g, ', ').trim();
        if (aiResult.audioBase64) injectInlineBase64Audio(cleanReply, aiResult.audioBase64);
        recordConversationTurn(transcript, 'chat', cleanReply);
        announce(cleanReply, { interrupt: true, icon: '💬' });
        return;
      }

      let executedAny = false;
      const summaryNames = [];
      for (const item of validActions) {
        if (item.action === 'chat' || item.action === 'clarify') continue;
        const mapped = mapAiActionToIntent(item.action, item.params || {});
        if (mapped) {
          summaryNames.push(item.action);
          executeParsedVoiceCommand(mapped);
          executedAny = true;
        }
      }
      if (executedAny) {
        playSoftChime('confirm');
        recordConversationTurn(transcript, summaryNames.join(' + '));
        // Refresh newly learned exact phrases & templates into browser RAM for instant <1ms recall next time
        loadLearnedCommands();
        return;
      }
    }

    // Neither Tier 1 nor Tier 2 understood it: ask a smart contextual follow-up instead of giving up
    if (stage === 'initial') {
      playSoftChime('error');
      const smartQ = (aiResult && aiResult.reply) ? aiResult.reply : buildLocalClarifyQuestion(transcript);
      askClarifyAndListen(transcript, smartQ);
    } else {
      resetNoelSession();
    }
  }

  async function queryNoelAIBrain(text) {
    try {
      const elapsedSec = Math.round(getCurrentElapsedMs() / 1000);
      const remainingSec = Math.max(0, Math.round((state.totalMs - getCurrentElapsedMs()) / 1000));
      const context = {
        status: state.status,
        elapsedSeconds: elapsedSec,
        remainingSeconds: remainingSec,
        timeIntervalSeconds: state.timeIntervalSeconds,
        remainingAnnouncements: getRemainingAnnouncementsCount(),
        snoozedCount: state.snoozedCount,
        remainingTasks: getRemainingTasks().map((t, i) => ({
          number: i + 1,
          title: t.title,
          estMinutes: t.estMinutes || null,
          dueBy: t.dueBy || null,
        })),
      };

      const res = await fetch('/api/understand', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          context,
          history: state.conversationHistory,
          apiKey: state.geminiApiKey,
          includeAudio: true,
          rate: getTtsRateStr(),
          pitch: getTtsPitchStr(),
        }),
      });
      if (!res.ok) return null;
      return await res.json();
    } catch (_) {
      return null;
    }
  }

  function mapAiActionToIntent(action, params) {
    const simpleActions = new Set([
      'pause',
      'continue',
      'end',
      'complete_current',
      'complete_all',
      'query_time',
      'query_current_task',
      'query_next_task',
      'query_task_count',
      'query_task_list',
      'query_announcement_count',
      'query_next_announcement',
      'query_pace',
      'query_next_deadline',
      'announce_target_deadline',
      'announce_target_total',
      'undo_last_task',
      'unsnooze_all',
    ]);
    if (simpleActions.has(action)) return action;

    if (action === 'snooze') {
      return { type: 'snooze', count: Math.max(1, parseInt(params.count, 10) || 1) };
    }
    if (action === 'pause_for') {
      return { type: 'pause_for', seconds: Math.max(60, parseInt(params.seconds, 10) || 0) };
    }
    if (action === 'adjust_pause') {
      const delta = parseInt(params.deltaSeconds ?? params.seconds, 10) || 0;
      return delta !== 0 ? { type: 'adjust_pause', deltaSeconds: delta } : null;
    }
    if (action === 'adjust_pause_neg') {
      const secs = Math.abs(parseInt(params.seconds, 10) || 0);
      return secs > 0 ? { type: 'adjust_pause', deltaSeconds: -secs } : null;
    }
    if (action === 'complete_task') {
      const name = String(params.taskName || params.title || '').trim();
      return name ? { type: 'complete_task', taskName: name } : null;
    }
    if (action === 'switch_task') {
      const name = String(params.taskName || params.title || '').trim();
      return name ? { type: 'switch_task', taskName: name } : null;
    }
    if (action === 'insert_task_now') {
      const title = String(params.title || params.taskName || '').trim();
      const mins = Math.max(0, parseInt(params.minutes, 10) || 0);
      return title ? { type: 'insert_task_now', title, minutes: mins } : null;
    }
    if (action === 'run_parallel_task') {
      const title = String(params.title || params.taskName || '').trim();
      const mins = Math.max(0, parseInt(params.minutes, 10) || 0);
      return title ? { type: 'run_parallel_task', title, minutes: mins } : null;
    }
    if (action === 'switch_announcement_task') {
      const name = String(params.taskName || params.title || '').trim();
      return name ? { type: 'switch_announcement_task', taskName: name } : null;
    }
    if (action === 'extend_timer') {
      const secs = parseInt(params.seconds, 10) || 0;
      return secs > 0 ? { type: 'extend_timer', seconds: secs } : null;
    }
    if (action === 'reduce_timer') {
      const secs = parseInt(params.seconds, 10) || 0;
      return secs > 0 ? { type: 'reduce_timer', seconds: secs } : null;
    }
    if (action === 'interval_update') {
      return { type: 'interval_update', seconds: Math.max(0, parseInt(params.seconds, 10) || 0) };
    }
    if (action === 'add_task' && params.title) {
      return {
        type: 'add_task',
        title: String(params.title).trim(),
        position: params.position || 'end',
        targetRef: params.targetRef ? String(params.targetRef).trim() : '',
        estMinutes: params.estMinutes ? Math.max(1, parseInt(params.estMinutes, 10) || 0) : null,
        dueBy: params.dueBy ? String(params.dueBy).trim() : null,
      };
    }
    if (action === 'set_task_time') {
      return {
        type: 'set_task_time',
        targetRef: params.targetRef ? String(params.targetRef).trim() : 'current',
        estMinutes: params.estMinutes ? Math.max(1, parseInt(params.estMinutes, 10) || 0) : null,
        deltaMinutes: typeof params.deltaMinutes === 'number' ? Math.round(params.deltaMinutes) : null,
        dueBy: params.dueBy ? String(params.dueBy).trim() : null,
        clearEst: Boolean(params.clearEst),
        clearDue: Boolean(params.clearDue),
      };
    }
    if (action === 'delete_task' && params.targetRef) {
      return { type: 'delete_task', targetRef: String(params.targetRef).trim() };
    }
    if (action === 'edit_task' && params.targetRef && params.newTitle) {
      return {
        type: 'edit_task',
        targetRef: String(params.targetRef).trim(),
        newTitle: String(params.newTitle).trim(),
      };
    }
    if (action === 'move_task' && params.sourceRef) {
      return {
        type: 'move_task',
        sourceRef: String(params.sourceRef).trim(),
        position: params.position || 'first',
        targetRef: params.targetRef ? String(params.targetRef).trim() : '',
      };
    }
    if (action === 'shuffle_tasks') {
      return { type: 'shuffle_tasks' };
    }
    return null;
  }

  // Commands that are unambiguous on interim speech and can fire immediately
  function isImmediateIntent(intent) {
    if (typeof intent === 'string') {
      return [
        'pause',
        'continue',
        'end',
        'query_time',
        'query_current_task',
        'query_next_task',
        'query_task_count',
        'query_task_list',
        'query_announcement_count',
        'query_next_announcement',
        'unsnooze_all',
      ].includes(intent);
    }
    return false;
  }

  // =========================================================================
  // Spoken Duration & Number Parsing (Hours, Minutes, Seconds)
  // =========================================================================
  function wordsToNumbersInText(rawText) {
    let text = (rawText || '').toLowerCase().replace(/-/g, ' ');

    text = text
      .replace(/\b(?:an?|one|1)\s+hour\s+and\s+(?:a\s+)?half\b/g, '90 minutes')
      .replace(/\b(?:one|1|an?)\s+and\s+(?:a\s+)?half\s+hours?\b/g, '90 minutes')
      .replace(/\b(?:a|one|1)\s+minute\s+and\s+(?:a\s+)?half\b/g, '90 seconds')
      .replace(/\b(?:one|1|a)\s+and\s+(?:a\s+)?half\s+minutes?\b/g, '90 seconds')
      .replace(/\bhalf\s+(?:an?\s+)?hour\b/g, '30 minutes')
      .replace(/\bquarter\s+(?:of\s+an?\s+)?hour\b/g, '15 minutes')
      .replace(/\bhalf\s+(?:a\s+)?minute\b/g, '30 seconds');

    const tensMap = {
      twenty: 20,
      thirty: 30,
      forty: 40,
      fifty: 50,
      sixty: 60,
      seventy: 70,
      eighty: 80,
      ninety: 90,
    };
    const onesMap = {
      one: 1,
      two: 2,
      three: 3,
      four: 4,
      five: 5,
      six: 6,
      seven: 7,
      eight: 8,
      nine: 9,
    };
    const teensMap = {
      ten: 10,
      eleven: 11,
      twelve: 12,
      thirteen: 13,
      fourteen: 14,
      fifteen: 15,
      sixteen: 16,
      seventeen: 17,
      eighteen: 18,
      nineteen: 19,
    };

    const tensKeys = Object.keys(tensMap).join('|');
    const onesKeys = Object.keys(onesMap).join('|');
    text = text.replace(new RegExp(`\\b(${tensKeys})\\s+(${onesKeys})\\b`, 'g'), (_, tWord, oWord) =>
      String(tensMap[tWord] + onesMap[oWord])
    );

    const allSingle = { ...tensMap, ...teensMap, ...onesMap };
    const singleKeys = Object.keys(allSingle).join('|');
    text = text.replace(new RegExp(`\\b(${singleKeys})\\b`, 'g'), (_, w) => String(allSingle[w]));

    text = text.replace(/\b(?:a|an)\s+(hours?|hrs?|minutes?|mins?|seconds?|secs?)\b/g, '1 $1');
    return text;
  }

  function parseSpokenDurationSeconds(rawText, allowBareNumber = false) {
    const text = wordsToNumbersInText(rawText);
    let totalSec = 0;
    let matched = false;

    const hmsColon = text.match(/\b(\d{1,2}):(\d{2}):(\d{2})\b/);
    if (hmsColon) {
      totalSec =
        parseInt(hmsColon[1], 10) * 3600 +
        parseInt(hmsColon[2], 10) * 60 +
        parseInt(hmsColon[3], 10);
      return totalSec > 0 ? totalSec : 0;
    }

    const hrRegex = /(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)\b/g;
    const minRegex = /(\d+(?:\.\d+)?)\s*(?:minutes?|mins?|m)\b/g;
    const secRegex = /(\d+(?:\.\d+)?)\s*(?:seconds?|secs?|s)\b/g;

    let m;
    while ((m = hrRegex.exec(text)) !== null) {
      totalSec += Math.round(parseFloat(m[1]) * 3600);
      matched = true;
    }
    while ((m = minRegex.exec(text)) !== null) {
      totalSec += Math.round(parseFloat(m[1]) * 60);
      matched = true;
    }
    while ((m = secRegex.exec(text)) !== null) {
      totalSec += Math.round(parseFloat(m[1]));
      matched = true;
    }

    if (!matched && allowBareNumber) {
      const bareMatch = text.match(/\b(\d+(?:\.\d+)?)\b/);
      if (bareMatch) {
        const mins = parseFloat(bareMatch[1]);
        if (mins > 0) {
          totalSec = Math.round(mins * 60);
          matched = true;
        }
      }
    }

    return matched && totalSec > 0 ? totalSec : 0;
  }

  // =========================================================================
  // Flexible Natural Voice Command Parser (All 17 Features)
  // =========================================================================
  function findTaskBySpokenRef(refText) {
    const clean = (refText || '').toLowerCase().replace(/^task\s+/, '').trim();
    if (!clean) return null;

    const rem = getRemainingTasks();
    const numConverted = wordsToNumbersInText(clean);
    const numMatch = numConverted.match(/^(?:number\s+)?(\d+)$/);
    if (numMatch) {
      const idx = parseInt(numMatch[1], 10) - 1;
      if (idx >= 0 && idx < rem.length) return rem[idx];
      if (idx >= 0 && idx < state.tasks.length) return state.tasks[idx];
    }

    // Exact or substring match against remaining tasks first, then all tasks
    return (
      rem.find((t) => t.title.toLowerCase() === clean) ||
      rem.find((t) => t.title.toLowerCase().includes(clean) || clean.includes(t.title.toLowerCase())) ||
      state.tasks.find((t) => t.title.toLowerCase().includes(clean)) ||
      null
    );
  }

  function parseVoiceCommand(rawText) {
    const t = (rawText || '').toLowerCase().trim();
    if (!t) return null;

    // -1. Dismiss follow-up listening immediately (bare "stop" never ends the timer)
    if (
      /^(that'?s it|that is it|nothing else|nothing|never ?mind|stop listening|stop talking|be quiet|quiet|hush|shh+|i'?m good|all good|okay|ok|thank you|thanks)\b/.test(t) ||
      /^(stop)[.!?]*$/.test(t)
    ) {
      return 'dismiss_listening';
    }

    // 0b. Increase / decrease / set pause announcement interval
    if (/\bpause\b/.test(t) && /\binterval\b/.test(t)) {
      const durSec = parseSpokenDurationSeconds(t, false);
      if (/\b(increase|add|longer|more|extend)\b/.test(t)) {
        return { type: 'adjust_pause_interval', deltaSec: durSec > 0 ? durSec : 60 };
      }
      if (/\b(decrease|reduce|shorter|less|subtract|lower)\b/.test(t)) {
        return { type: 'adjust_pause_interval', deltaSec: -(durSec > 0 ? durSec : 60) };
      }
      if (durSec > 0) {
        return { type: 'set_pause_interval', seconds: durSec };
      }
    }

    // 0c. Side / task timer ("set a side timer for 15 minutes")
    if (/\b(side\s*timer|task\s*timer)\b/.test(t)) {
      const durSec = parseSpokenDurationSeconds(t, false);
      if (durSec > 0) {
        return { type: 'set_side_timer', minutes: Math.max(1, Math.round(durSec / 60)) };
      }
    }

    // 0. Flexible task timer / time per flexible task
    if (
      /\bflexible\b/.test(t) &&
      /\b(time|timer|left|remaining|much|long|minutes|hours|each|per)\b/.test(t)
    ) {
      return 'flexible_task_time';
    }

    // 1. Unsnooze announcements
    if (/\b(unsnooze|resume announcements|unmute announcements|turn on announcements)\b/.test(t)) {
      return 'unsnooze_all';
    }

    // 2. Snooze N upcoming announcements (also handles casual "don't disturb / bother me for next 2 updates")
    if (
      (/\b(snooze|skip|mute|silence|quiet)\b/.test(t) || /\b(don't|do not)\s+(bother|disturb|interrupt)\b/.test(t)) &&
      /\b(announcement|announcements|update|updates|next|for)\b/.test(t)
    ) {
      const numText = wordsToNumbersInText(t);
      const numMatch = numText.match(/\b(\d+)\b/);
      const count = numMatch ? Math.max(1, parseInt(numMatch[1], 10)) : 1;
      return { type: 'snooze', count };
    }

    // 3.0 Set/Extend Timer End Date & Time (e.g. "extend timer to tomorrow 2 am", "set end date to December 15 at 5 pm", "add 1 day")
    const dayDeltaMatch = t.match(/\b(add|extend|increase|push|reduce|shorten|subtract)\s+(?:timer\s+)?(?:by\s+)?(\d+|one|two|three|four|five|six|seven)\s+days?\b/);
    if (dayDeltaMatch && !/\b(task|interval)\b/.test(t)) {
      const wordMap = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 };
      const days = wordMap[dayDeltaMatch[2]] || parseInt(dayDeltaMatch[2], 10) || 0;
      if (days > 0) {
        const isReduce = /^(reduce|shorten|subtract)$/.test(dayDeltaMatch[1]);
        return { type: isReduce ? 'reduce_timer' : 'extend_timer', seconds: days * 86400 };
      }
    }
    if (/\b(end|timer|until|extend|set|change|move)\b/.test(t) && /\b(tomorrow|today|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\b/.test(t) && !/\btask\b/.test(t)) {
      const now = new Date();
      let targetDate = null;
      if (/\btomorrow\b/.test(t)) {
        targetDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      } else if (/\btoday\b/.test(t)) {
        targetDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      } else {
        const months = { jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11 };
        const dm = t.match(/\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\s+(\d{1,2})(?:st|nd|rd|th)?\b/);
        if (dm) {
          const mo = months[dm[1]];
          const dy = parseInt(dm[2], 10);
          let yr = now.getFullYear();
          const cand = new Date(yr, mo, dy);
          if (cand < new Date(now.getFullYear(), now.getMonth(), now.getDate())) yr += 1;
          targetDate = new Date(yr, mo, dy);
        }
      }
      if (targetDate) {
        const tm = t.match(/\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/i) || t.match(/\bat\s+(\d{1,2}):(\d{2})\b/i);
        let hhmm = '';
        if (tm) {
          let hh = parseInt(tm[1], 10);
          const mm = tm[2] ? parseInt(tm[2], 10) : 0;
          const ap = (tm[3] || '').toLowerCase().replace(/\./g, '');
          if (ap === 'pm' && hh < 12) hh += 12;
          if (ap === 'am' && hh === 12) hh = 0;
          hhmm = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
        }
        return { type: 'set_end_datetime', dateKey: getLocalDateKey(targetDate), hhmm };
      }
    }

    // 3a. Reduce / Shorten Timer (all natural phrasings: reduce, decrease, subtract, deduct, minus, take off, take away, remove, cut, trim, drop, knock off, shave off, shorten, shorter, less, earlier, pull back, bring forward)
    if (
      /\b(reduce|decrease|subtract|deduct|minus|take off|take away|remove|cut|cut down|trim|drop|knock off|shave off|shorten|shorter|less|earlier|early|pull back|bring forward)\b/.test(t) &&
      !/\b(task|before|after|interval|announcement)\b/.test(t)
    ) {
      const durSec = parseSpokenDurationSeconds(t, false);
      if (durSec > 0) {
        return { type: 'reduce_timer', seconds: durSec };
      }
    }

    // 3b. Extend / Increase Timer (e.g. "add 10 minutes", "give me 5 more minutes", "push timer by 15 mins")
    if (/\b(add|increase|extend|give me|more|extra|push)\b/.test(t) && !/\b(task|before|after)\b/.test(t)) {
      const durSec = parseSpokenDurationSeconds(t, false);
      if (durSec > 0) {
        return { type: 'extend_timer', seconds: durSec };
      }
    }

    // 4. Change Time Announcement Interval (single interval)
    if (
      /\binterval\b/.test(t) ||
      (/\b(change|update|set|adjust)\b/.test(t) && /\b(announcement|announce|time update)\b/.test(t))
    ) {
      const durSec = parseSpokenDurationSeconds(t, false);
      return { type: 'interval_update', seconds: durSec };
    }

    // 5. Queries (Instant spoken replies, no confirmation needed)
    if (
      /\b(when is( the)? next (announcement|update)|how long (until|for|to)( the)? next (announcement|update)|how much time (until|for|left for)( the)? next (announcement|update)|next (announcement|update))\b/.test(
        t
      )
    ) {
      return 'query_next_announcement';
    }

    if (
      /\b(how much time|how am i doing on time|time completed|time passed|time left|time remaining|time status|what is the time left|how long left|how long have i been)\b/.test(
        t
      )
    ) {
      return 'query_time';
    }

    if (/\b(how many( more)? (announcements?|updates?)( are)? (left|remaining)|number of (announcements?|updates?) left)\b/.test(t)) {
      return 'query_announcement_count';
    }

    if (/\b(how many( more)? tasks?( are)? (left|remaining)|number of tasks left)\b/.test(t)) {
      return 'query_task_count';
    }

    if (
      /\b(what are( all)?( the| my)?( remaining)? tasks?( left)?|list( all)?( the| my)?( remaining)? tasks?|read( my)?( remaining)? tasks?|show( remaining)? tasks?|what do i have left)\b/.test(
        t
      )
    ) {
      return 'query_task_list';
    }

    // Switch Announcement Target (Next Deadline vs Total Timer / End Time)
    if (
      /\b(announce|announcement|announcements|update|updates|countdown|count down|tag|switch|change|set|use|base|based|focus)\b/.test(t) &&
      /\b(deadline|deadlines|checkpoint|checkpoints|upcoming deadline|next deadline)\b/.test(t) &&
      !/\b(add|delete|remove|clear|what|when|how)\b/.test(t)
    ) {
      return 'announce_target_deadline';
    }
    if (
      /\b(announce|announcement|announcements|update|updates|countdown|count down|tag|switch|change|set|use|base|based|focus)\b/.test(t) &&
      /\b(total time|total timer|end time|end based|main timer|full timer|overall timer|normal announcement|regular announcement|session timer)\b/.test(t) &&
      !/\b(add|delete|remove|clear|what|when|how)\b/.test(t)
    ) {
      return 'announce_target_total';
    }

    if (
      (/\bwhat\b/.test(t) && /\bdeadlines?\b/.test(t)) ||
      (/\b(deadline|deadlines|checkpoint|checkpoints|due\s*time|due\s*by|what(?:'?s|\s+is)\s+due|anything\s+due|next\s+due|when\s+do\s+i\s+(?:have\s+to|need\s+to)|any\s+clash|any\s+clashes|conflicts|clashing)\b/.test(
        t
      ) &&
        !/\b(set|change|update|edit|add|create|remove|delete|clear|move|make|put)\b/.test(t))
    ) {
      return 'query_next_deadline';
    }

    if (/\b(what is( my| the)? next task|what's( my| the)? next task|up next|what comes next|what's next)\b/.test(t)) {
      return 'query_next_task';
    }

    if (
      /\b(what is( my| the)? current task|what's( my| the)? current task|which task am i (on|in)|what am i working on|what's on my plate)\b/.test(
        t
      ) ||
      /^current task$/.test(t)
    ) {
      return 'query_current_task';
    }

    // 6. Live Task Management (All require 10s confirmation)
    // 6a. Shuffle remaining tasks
    if (/\b(shuffle|reshuffle)\b/.test(t) && /\btasks?\b/.test(t)) {
      return { type: 'shuffle_tasks' };
    }

    // 6b. Move task to first/top
    const moveTopMatch = t.match(/\bmove\s+(?:task\s+)?(.+?)\s+to\s+(?:the\s+)?(?:first|top|start|beginning)\b/);
    if (moveTopMatch) {
      return { type: 'move_task', sourceRef: moveTopMatch[1].trim(), position: 'first' };
    }

    // 6c. Move task before/after another task
    const moveRelMatch = t.match(/\bmove\s+(?:task\s+)?(.+?)\s+(before|after)\s+(?:task\s+)?(.+)$/);
    if (moveRelMatch) {
      return {
        type: 'move_task',
        sourceRef: moveRelMatch[1].trim(),
        position: moveRelMatch[2],
        targetRef: moveRelMatch[3].trim(),
      };
    }

    // 6d. Edit / Rename task
    const editMatch = t.match(/\b(?:edit|rename|change)\s+task\s+(.+?)\s+to\s+(.+)$/);
    if (editMatch) {
      return { type: 'edit_task', targetRef: editMatch[1].trim(), newTitle: editMatch[2].trim() };
    }

    // 6e. Remove / Delete task
    const deleteMatch = t.match(/\b(?:remove|delete)\s+task\s+(.+)$/);
    if (deleteMatch) {
      return { type: 'delete_task', targetRef: deleteMatch[1].trim() };
    }

    // 6f. Add task before/after another task
    const addRelMatch = t.match(/\badd\s+(?:a\s+)?(?:new\s+)?(?:task\s+)?(?:called\s+|named\s+)?(.+?)\s+(before|after)\s+(?:task\s+)?(.+)$/);
    if (addRelMatch) {
      return {
        type: 'add_task',
        title: addRelMatch[1].trim(),
        position: addRelMatch[2],
        targetRef: addRelMatch[3].trim(),
      };
    }

    // 6g. Add task at end (including quick-capture phrases)
    const addMatch = t.match(/\b(?:add\s+(?:a\s+)?(?:new\s+)?task|quick\s+add(?:\s+task)?|capture\s+task|note\s+down|remember\s+to)\s+(?:called\s+|named\s+)?(.+)$/);
    if (addMatch) {
      return { type: 'add_task', title: addMatch[1].trim(), position: 'end' };
    }

    // 7. All tasks completed (check BEFORE single task done!)
    if (
      /\b(done with all|completed all|finished all|all( the)? tasks?( are)? (done|completed|finished)|all done|everything( is)? (done|completed|finished)|done with everything|completed everything|finished everything|no more tasks)\b/.test(
        t
      )
    ) {
      return 'complete_all';
    }

    // 8. Current task completed (including casual "knocked this out", "wrapped up this one")
    if (
      /\b(done with (the |this |current |my )?task|completed (the |this |current |my )?task|finished (the |this |current |my )?task|(current |this |the )?task( is)? (done|completed|finished)|i am done|i'm done|mark( it| task)? done|finished it|completed it|knocked (this|it) out|wrapped (this|it) up)\b/.test(
        t
      )
    ) {
      return 'complete_current';
    }

    // 9. End / Stop timer
    if (
      /\b(end( the)? timer|stop( the)? timer|finish( the)? timer|end( the)? session|stop( the)? session|cancel( the)? timer|quit( the)? timer|end now|stop now|wrap up( the)? timer)\b/.test(
        t
      )
    ) {
      return 'end';
    }

    // 10. Continue / Resume timer
    if (
      /\b(continue( the)? timer|resume( the)? timer|start( the)? timer|start again|unpause|resume|continue|keep going|let's go|i'm back)\b/.test(
        t
      )
    ) {
      return 'continue';
    }

    // 10b. Timed Pause ("pause for 5 minutes", "take a 10 minute break", "break for 5 mins")
    if (
      /\b(pause|break|hold on|rest)\b/.test(t) &&
      /\bfor\b|\bbreak\b/.test(t)
    ) {
      const durSec = parseSpokenDurationSeconds(t, false);
      if (durSec > 0) {
        return { type: 'pause_for', seconds: durSec };
      }
    }

    // 10c. Adjust timed pause ("increase pause by 5 minutes", "decrease pause by 2 minutes")
    if (/\b(pause|break)\b/.test(t) && /\b(increase|extend|add|decrease|reduce|shorten)\b/.test(t)) {
      const durSec = parseSpokenDurationSeconds(t, false);
      if (durSec > 0) {
        const isNeg = /\b(decrease|reduce|shorten)\b/.test(t);
        return { type: 'adjust_pause', deltaSeconds: isNeg ? -durSec : durSec };
      }
    }

    // 11. Pause timer (executes immediately, no confirmation needed)
    if (/\b(pause( the)? timer|pause it|pause|hold on|freeze( the)? timer|take a break|need a break|give me a second)\b/.test(t)) {
      return 'pause';
    }

    // 12. Focus Music Voice Controls (0ms instant)
    if (/\b(play|start|turn on|enable)\s+(focus\s+)?music\b/.test(t)) return 'music_on';
    if (/\b(stop|pause|turn off|mute|disable)\s+(focus\s+)?music\b/.test(t)) return 'music_off';
    if (/\b(music louder|turn up( the)? music|volume up|louder music)\b/.test(t)) return 'music_up';
    if (/\b(music quieter|turn down( the)? music|lower( the)? music|volume down|quieter music)\b/.test(t)) return 'music_down';
    if (/\b(next track|change( the)? music|switch( the)? music|different music)\b/.test(t)) return 'music_next';

    // 13. Extra Instant Queries (Clock time, End time, Progress %, Completed count, Skip/Defer task)
    if (/\b(what time is it|current time|tell me the time)\b/.test(t)) return 'query_clock_time';
    if (/\b(when does( the)? timer end|what time do i finish|end time|finish time)\b/.test(t)) return 'query_end_time';
    if (/\b(how far along|my progress|what percentage|percent done)\b/.test(t)) return 'query_progress';
    if (/\b(how many tasks (have i )?(finished|completed|done)|completed tasks)\b/.test(t)) return 'query_completed_count';
    if (/\b(skip this task|skip current task|move this to the end|do this later|defer this task)\b/.test(t)) return 'skip_current_task';
    if (/\b(undo|reopen|uncheck|bring back)\b.*\b(task|last|that|it|completed)\b|\bundo that\b/.test(t)) return 'undo_last_task';
    if (/\b(next deadline|any clash|any clashes|deadline conflict|conflicts|clashing)\b/.test(t)) return 'query_next_deadline';

    // 14. Category 1 & 2: Instant Chat, Greetings, False Alarms & Focus Coaching (0ms, zero AI call!)
    const instantReply = matchInstantScenarioReply(t);
    if (instantReply) {
      return { type: 'instant_chat', reply: instantReply };
    }

    return null;
  }

  function matchInstantScenarioReply(t) {
    if (/^(hi|hello|hey|good morning|good afternoon|good evening)(\s+jerry)?$/.test(t)) {
      return 'Hey there! Ready whenever you are.';
    }
    if (/\b(are you there|you listening|you still there|can you hear me)\b/.test(t)) {
      return 'Right here, listening.';
    }
    if (/^(never mind|nevermind|forget it|nothing|false alarm|my bad|didn t mean to|didn't mean to)[.!]?$/.test(t)) {
      return 'No problem, back to focus.';
    }
    if (/\b(one second|wait a sec|give me a moment|just a second)\b/.test(t)) {
      return "Take your time, I'm here.";
    }
    if (/\b(thank you|thanks|appreciate it|good job|you re awesome|nice job)\b/.test(t)) {
      return 'Anytime! Keep up the great focus.';
    }
    if (/\b(who are you|what can you do|help me|what are your commands)\b/.test(t)) {
      return "I'm Jerry, your focus assistant. You can ask me to pause, add time, check your pace, or manage your tasks.";
    }
    if (/\b(i m tired|im tired|so sleepy|exhausted|feeling tired)\b/.test(t)) {
      return 'Take a deep breath, grab some water, or say pause if you need a quick breather.';
    }
    if (/\b(distracted|can t focus|cant focus|losing focus|hard to focus)\b/.test(t)) {
      return 'No worries, just lock in on one small step for the next five minutes.';
    }
    if (/\b(stressed|overwhelmed|too much to do|anxious)\b/.test(t)) {
      return 'One task at a time. Focus only on what is right in front of you.';
    }
    if (/\b(i m stuck|im stuck|this is hard|don t know what to do)\b/.test(t)) {
      return 'Try breaking it into the smallest possible next step, or switch to an easier task for momentum.';
    }
    if (/\b(i m bored|im bored|this is boring|so bored)\b/.test(t)) {
      return 'Try racing the timer for the next ten minutes to make it a game.';
    }
    if (/\b(motivate me|give me a boost|let s go|lets go|encourage me)\b/.test(t)) {
      return "You're doing great. Stay locked in and finish strong!";
    }
    if (/\b(on fire|almost done|crushing it|killing it)\b/.test(t)) {
      return 'Love that energy! Keep the momentum rolling.';
    }
    return null;
  }

  function executeParsedVoiceCommand(intent) {
    if (intent === 'dismiss_listening') {
      state.suppressNextFollowup = true;
      resetNoelSession();
      return;
    }
    // Instant pre-cached chat / coaching replies (0ms, zero AI call)
    if (intent && typeof intent === 'object' && intent.type === 'set_end_datetime') {
      const curEndMs = state.pinnedEndEpochMs > 0
        ? state.pinnedEndEpochMs
        : Date.now() + Math.max(0, state.totalMs - getCurrentElapsedMs());
      const curD = new Date(curEndMs);
      const hhmm = intent.hhmm || `${String(curD.getHours()).padStart(2, '0')}:${String(curD.getMinutes()).padStart(2, '0')}`;
      const res = buildTargetEpochFromDateAndClock(intent.dateKey, hhmm, false);
      if (!res || res.isPast || !res.epochMs) {
        announce('That date and time is already in the past.', { interrupt: true, icon: '⚠️' });
        return;
      }
      const deltaSec = Math.round((res.epochMs - curEndMs) / 1000);
      state.pinnedEndClock = hhmm;
      state.pinnedEndEpochMs = res.epochMs;
      if (deltaSec > 0) {
        applyExtendTimer(deltaSec);
      } else if (deltaSec < 0) {
        applyReduceTimer(Math.abs(deltaSec));
      } else {
        announce('Timer already ends at that date and time.', { interrupt: true, icon: 'ℹ️' });
      }
      return;
    }

    if (intent && typeof intent === 'object' && intent.type === 'instant_chat') {
      state.suppressNextFollowup = true;
      announce(intent.reply, { interrupt: true, icon: '💬' });
      return;
    }

    if (intent && typeof intent === 'object' && (intent.type === 'adjust_pause_interval' || intent.type === 'set_pause_interval')) {
      const cur = state.pauseAnnounceIntervalSec || 60;
      const next = intent.type === 'set_pause_interval'
        ? Math.max(10, Math.min(3600, intent.seconds))
        : Math.max(10, Math.min(3600, cur + intent.deltaSec));
      state.pauseAnnounceIntervalSec = next;
      if (state.status === 'paused' && !state.timedPauseEndMs) {
        state.nextUntimedPauseAnnounceMs = Date.now() + next * 1000;
      }
      saveSettings();
      const mins = Math.round(next / 60);
      const label = next < 60 ? `${next} seconds` : `${mins} ${mins === 1 ? 'minute' : 'minutes'}`;
      announce(`Pause interval set to every ${label}.`, { interrupt: true, icon: '⏸️' });
      return;
    }

    if (intent && typeof intent === 'object' && intent.type === 'set_side_timer') {
      const active = getCurrentActiveTask();
      if (!active) {
        announce('There is no active task to set a side timer for.', { interrupt: true, icon: '⏱️' });
      } else {
        active.estMinutes = intent.minutes;
        saveTasks();
        renderTasks();
        renderLiveTaskList();
        announce(`Set ${formatEstMinutes(intent.minutes)} timer for ${active.title}.`, { interrupt: true, icon: '⏱️' });
      }
      return;
    }

    if (intent === 'flexible_task_time') {
      const sched = computeTaskSchedule();
      const flexItems = sched.items.filter((it) => it.isFlexible && !it.isParallel);
      if (flexItems.length === 0) {
        announce('You have no flexible tasks remaining.', { interrupt: true, icon: '⏱️' });
      } else {
        const perMin = Math.max(0, Math.round(flexItems[0].allocatedMs / 60000));
        const count = flexItems.length;
        announce(
          `You have ${formatEstMinutes(perMin)} per flexible task across ${count} ${count === 1 ? 'task' : 'tasks'}.`,
          { interrupt: true, icon: '⏱️' }
        );
      }
      return;
    }

    // Focus Music voice controls
    if (intent === 'music_on') {
      state.musicEnabled = true;
      updateFocusMusicUI();
      startFocusMusic();
      announce('Starting focus music.', { interrupt: true, icon: '🎧' });
      return;
    }
    if (intent === 'music_off') {
      state.musicEnabled = false;
      updateFocusMusicUI();
      stopFocusMusic(false);
      announce('Focus music paused.', { interrupt: true, icon: '🔇' });
      return;
    }
    if (intent === 'music_up' || intent === 'music_down') {
      const delta = intent === 'music_up' ? 15 : -15;
      state.musicVolume = Math.max(5, Math.min(100, (state.musicVolume || 35) + delta));
      saveSettings();
      updateFocusMusicUI();
      if (focusMusic.isPlaying && focusMusic.ctx && focusMusic.masterGain) {
        try {
          focusMusic.masterGain.gain.setTargetAtTime(musicVolumeToGain(state.musicVolume), focusMusic.ctx.currentTime, 0.08);
        } catch (_) { }
      }
      announce(intent === 'music_up' ? 'Turning focus music up.' : 'Turning focus music down.', {
        interrupt: true,
        icon: '🔊',
      });
      return;
    }
    if (intent === 'music_next') {
      const keys = Object.keys(FOCUS_MUSIC_PRESETS);
      const curIdx = Math.max(0, keys.indexOf(state.musicPreset));
      state.musicPreset = keys[(curIdx + 1) % keys.length];
      saveSettings();
      updateFocusMusicUI();
      if (state.musicEnabled) applyFocusMusicPreset(getActiveFocusPreset());
      const nextPreset = getActiveFocusPreset();
      announce(`Switching focus music to ${nextPreset.name}.`, { interrupt: true, icon: '🎵' });
      return;
    }

    // Extra Instant Queries
    if (intent === 'query_clock_time') {
      const nowStr = formatTimeInZone(new Date(), state.timezone, false);
      announce(`It is currently ${nowStr}.`, { interrupt: true, icon: '🕒' });
      return;
    }
    if (intent === 'query_end_time') {
      const endStr = getProjectedEndTimeString();
      announce(`Your timer will end at ${endStr}.`, { interrupt: true, icon: '🏁' });
      return;
    }
    if (intent === 'query_progress') {
      const elapsedMs = getCurrentElapsedMs();
      const pct = state.totalMs > 0 ? Math.min(100, Math.round((elapsedMs / state.totalMs) * 100)) : 0;
      announce(`You are ${pct} percent through your session.`, { interrupt: true, icon: '📊' });
      return;
    }
    if (intent === 'query_completed_count') {
      const total = state.tasks.length;
      const done = state.tasks.filter((t) => t.completed).length;
      announce(`You have completed ${done} of ${total} tasks so far.`, { interrupt: true, icon: '✅' });
      return;
    }
    if (intent === 'skip_current_task') {
      const rem = getRemainingTasks();
      if (rem.length <= 1) {
        announce('There is no next task after this one.', { interrupt: true, icon: '➡️' });
        return;
      }
      const active = rem[0];
      const idx = state.tasks.findIndex((t) => t.id === active.id);
      if (idx !== -1) {
        const [moved] = state.tasks.splice(idx, 1);
        state.tasks.push(moved);
        saveTasks();
        renderLiveTaskList();
        updateFocusTaskCard();
        const nextActive = getCurrentActiveTask();
        announce(`Done! Moved ${moved.title}. Current task: ${nextActive ? nextActive.title : ''}.`, {
          interrupt: true,
          icon: '🔀',
        });
      }
      return;
    }

    // Queries (instant answers)
    if (intent === 'query_time') {
      const elapsedMs = getCurrentElapsedMs();
      const remainingMs = Math.max(0, state.totalMs - elapsedMs);
      announce(
        `${formatSpokenHoursMinutes(elapsedMs)} has been completed, and ${formatSpokenHoursMinutes(remainingMs)} is left.`,
        { interrupt: true, icon: '⏱️' }
      );
      return;
    }

    if (intent === 'query_current_task') {
      const active = getCurrentActiveTask();
      announce(
        active ? `Your current task is ${active.title}.` : 'All your tasks are completed.',
        { interrupt: true, icon: '📌' }
      );
      return;
    }

    if (intent === 'query_next_task') {
      const next = getNextTaskAfterCurrent();
      announce(
        next ? `Your next task is ${next.title}.` : 'There is no next task after this one.',
        { interrupt: true, icon: '➡️' }
      );
      return;
    }

    if (intent === 'query_next_announcement') {
      const elapsedMs = getCurrentElapsedMs();
      if (state.nextTimeAnnounceMs >= state.totalMs - 1000) {
        announce('There are no more scheduled announcements left in this timer.', { interrupt: true, icon: '🔔' });
      } else {
        const msLeft = Math.max(0, state.nextTimeAnnounceMs - elapsedMs);
        const durStr = formatJerryDuration(msLeft);
        const msg =
          state.snoozedCount > 0
            ? `The next announcement in ${durStr} is currently snoozed.`
            : `Your next announcement is in ${durStr}.`;
        announce(msg, { interrupt: true, icon: '🔔' });
      }
      return;
    }

    if (intent === 'query_announcement_count') {
      const left = getRemainingAnnouncementsCount();
      let msg = '';
      if (left === 0) {
        msg = 'There are no more scheduled announcements left in this timer.';
      } else {
        const base =
          left === 1
            ? 'There is 1 announcement left in this timer.'
            : `There are ${left} announcements left in this timer.`;
        if (state.snoozedCount > 0) {
          const snoozed = Math.min(state.snoozedCount, left);
          msg = `${base} The next ${snoozed === 1 ? 'one is' : `${snoozed} are`} currently snoozed.`;
        } else {
          msg = base;
        }
      }
      announce(msg, { interrupt: true, icon: '🔔' });
      return;
    }

    if (intent === 'query_task_count') {
      const remCount = getRemainingTasks().length;
      const msg =
        remCount === 0
          ? 'All your tasks are completed.'
          : remCount === 1
            ? 'You have 1 task left.'
            : `You have ${remCount} tasks left.`;
      announce(msg, { interrupt: true, icon: '📋' });
      return;
    }

    if (intent === 'query_pace') {
      announce(buildSpokenPaceSummary(), { interrupt: true, icon: '📊' });
      return;
    }

    if (intent === 'undo_last_task') {
      const doneTasks = state.tasks.filter((t) => t.completed);
      if (doneTasks.length === 0) {
        announce('There are no completed tasks to undo.', { interrupt: true, icon: '↺' });
        return;
      }
      const lastDone = doneTasks.sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0))[0];
      reopenTask(lastDone);
      announce(`Reopened ${lastDone.title}.`, { interrupt: true, icon: '↺' });
      return;
    }

    if (intent === 'announce_target_deadline') {
      state.announceTarget = 'deadline';
      saveSettings();
      if (state.status !== 'idle') {
        state.nextTimeAnnounceMs = computeNextAlignedAnnounceMs(getCurrentElapsedMs());
        saveActiveSessionSnapshot();
      }
      if (el.annTargetTotalBtn && el.annTargetDeadlineBtn) {
        el.annTargetTotalBtn.classList.remove('active');
        el.annTargetTotalBtn.setAttribute('aria-selected', 'false');
        el.annTargetDeadlineBtn.classList.add('active');
        el.annTargetDeadlineBtn.setAttribute('aria-selected', 'true');
      }
      prefetchUpcomingFocusAnnouncements();
      announce('Got it. Interval announcements will now count down to your next upcoming deadline.', {
        interrupt: true,
        icon: '🚩',
      });
      return;
    }

    if (intent === 'announce_target_total') {
      state.announceTarget = 'total';
      saveSettings();
      if (state.status !== 'idle') {
        state.nextTimeAnnounceMs = computeNextAlignedAnnounceMs(getCurrentElapsedMs());
        saveActiveSessionSnapshot();
      }
      if (el.annTargetTotalBtn && el.annTargetDeadlineBtn) {
        el.annTargetTotalBtn.classList.add('active');
        el.annTargetTotalBtn.setAttribute('aria-selected', 'true');
        el.annTargetDeadlineBtn.classList.remove('active');
        el.annTargetDeadlineBtn.setAttribute('aria-selected', 'false');
      }
      prefetchUpcomingFocusAnnouncements();
      announce('Got it. Interval announcements are now back to your total timer.', {
        interrupt: true,
        icon: '⏱️',
      });
      return;
    }

    if (intent === 'query_next_deadline') {
      const nowMs = Date.now();
      const upcomingDeadlines = (state.tasks || [])
        .filter((t) => !t.completed && !t.skippedByOr && t.dueBy)
        .map((t) => ({ taskTitle: t.title, dueBy: t.dueBy, dueMs: getDueByEpochMs(t.dueBy) }))
        .filter((g) => g.dueMs && g.dueMs > nowMs)
        .sort((a, b) => a.dueMs - b.dueMs);
      if (upcomingDeadlines.length === 0) {
        announce('You have no upcoming deadlines left.', { interrupt: true, icon: '🚩' });
        return;
      }
      const next = upcomingDeadlines[0];
      const leftMs = Math.max(60000, next.dueMs - nowMs);
      const leftPhrase = formatSpokenHoursMinutes(leftMs);
      announce(
        `Your next deadline is ${next.taskTitle}. You have ${leftPhrase} left.`,
        { interrupt: true, icon: '🚩' }
      );
      return;
    }

    if (intent === 'query_task_list') {
      announce(buildNumberedRemainingTasksMessage(), { interrupt: true, icon: '📋' });
      return;
    }

    // Snooze / Unsnooze (confirmation required)
    if (intent === 'unsnooze_all') {
      openCmdConfirmModal(
        'unsnooze_all',
        'Unsnooze all announcements?',
        'Do you want to unsnooze all announcements?'
      );
      return;
    }

    if (intent && typeof intent === 'object' && intent.type === 'snooze') {
      const cnt = Math.max(1, parseInt(intent.count, 10) || 1);
      openCmdConfirmModal(
        'snooze',
        `Snooze the next ${cnt} ${cnt === 1 ? 'announcement' : 'announcements'}?`,
        `Do you want to snooze the next ${cnt} ${cnt === 1 ? 'announcement' : 'announcements'}?`,
        null,
        { count: cnt }
      );
      return;
    }

    if (intent && typeof intent === 'object' && intent.type === 'adjust_pause') {
      adjustTimedPause(intent.deltaSeconds);
      return true;
    }
    if (intent && typeof intent === 'object' && intent.type === 'complete_task') {
      const match = findTaskBySpokenName(intent.taskName);
      if (match && completeTaskById(match.id)) {
        announce(`Marked ${match.title} as done.`, { interrupt: true, icon: '✅' });
      } else {
        announce(`I couldn't find an open task matching ${intent.taskName}.`, { interrupt: true, icon: '🔍' });
      }
      return true;
    }
    if (intent && typeof intent === 'object' && intent.type === 'switch_task') {
      const match = findTaskBySpokenName(intent.taskName);
      if (match && switchToTaskNow(match.id)) {
        announce(`Switched to ${match.title}.`, { interrupt: true, icon: '▶️' });
      } else {
        announce(`I couldn't find an open task matching ${intent.taskName}.`, { interrupt: true, icon: '🔍' });
      }
      return true;
    }
    if (intent && typeof intent === 'object' && intent.type === 'insert_task_now') {
      const created = insertTaskAndDoNow(intent.title, intent.minutes || null);
      if (created) {
        announce(`Added ${created.title} and switched to it now.`, { interrupt: true, icon: '▶️' });
      }
      return true;
    }
    if (intent && typeof intent === 'object' && intent.type === 'run_parallel_task') {
      const existing = findTaskBySpokenName(intent.title);
      if (existing) {
        if (intent.minutes > 0 && !existing.estMinutes) existing.estMinutes = intent.minutes;
        startParallelTask(existing.id);
        announce(`Running ${existing.title} in parallel. Announcements stay on your current task.`, { interrupt: true, icon: '🔀' });
      } else {
        const newTask = {
          id: `task_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          title: intent.title,
          description: '',
          completed: false,
          estMinutes: intent.minutes > 0 ? intent.minutes : null,
          dueBy: null,
          spentMs: 0,
        };
        state.tasks.push(newTask);
        startParallelTask(newTask.id);
        announce(`Added ${newTask.title} and running it in parallel.`, { interrupt: true, icon: '🔀' });
      }
      return true;
    }
    if (intent && typeof intent === 'object' && intent.type === 'switch_announcement_task') {
      const match = findTaskBySpokenName(intent.taskName);
      if (match && setAnnouncementTask(match.id)) {
        announce(`Switched announcements to ${match.title}.`, { interrupt: true, icon: '🔊' });
      } else {
        announce(`I couldn't find a running task matching ${intent.taskName}.`, { interrupt: true, icon: '🔍' });
      }
      return true;
    }

    // Timed pause (10s confirmation)
    if (intent && typeof intent === 'object' && intent.type === 'pause_for') {
      if (state.status === 'running') {
        const durStr = formatSpokenDuration(intent.seconds * 1000);
        openCmdConfirmModal(
          'pause_for',
          `Pause the timer for ${durStr}?`,
          `Do you want to pause the timer for ${durStr}?`,
          null,
          { seconds: intent.seconds }
        );
      } else {
        announce('The timer is already paused.', { interrupt: true, icon: '⏸️' });
      }
      return;
    }

    // Pause (confirmation required)
    if (intent === 'pause') {
      if (state.status === 'running') {
        openCmdConfirmModal('pause', 'Pause the timer?', 'Do you want to pause the timer?');
      } else {
        announce('The timer is already paused.', { interrupt: true, icon: '⏸️' });
      }
      return;
    }

    // Continue (10s confirmation)
    if (intent === 'continue') {
      if (state.status === 'paused') {
        openCmdConfirmModal('continue', 'Continue the timer?', 'Do you want to continue the timer?');
      } else {
        announce('The timer is already running.', { interrupt: true, icon: '▶️' });
      }
      return;
    }

    // End timer (10s confirmation)
    if (intent === 'end') {
      openCmdConfirmModal('end', 'End the timer now?', 'Do you want to end the timer now?');
      return;
    }

    // Complete all tasks (10s confirmation)
    if (intent === 'complete_all') {
      const remaining = getRemainingTasks();
      if (remaining.length === 0) {
        openAllDoneChoiceModal();
      } else {
        openCmdConfirmModal(
          'complete_all',
          `Mark all ${remaining.length} remaining ${remaining.length === 1 ? 'task' : 'tasks'} complete?`,
          'Have you completed all the remaining tasks?'
        );
      }
      return;
    }

    // Complete current task (10s confirmation)
    if (intent === 'complete_current') {
      const active = getCurrentActiveTask();
      if (!active) {
        openAllDoneChoiceModal();
      } else {
        openCmdConfirmModal(
          'complete_current',
          `Completed "${active.title}"?`,
          `Have you completed ${active.title}?`,
          active.id
        );
      }
      return;
    }

    // Reduce timer (10s confirmation)
    if (intent && typeof intent === 'object' && intent.type === 'reduce_timer') {
      const durStr = formatSpokenDuration(intent.seconds * 1000);
      openCmdConfirmModal(
        'reduce_timer',
        `Reduce the timer by ${durStr}?`,
        `Do you want to reduce the timer by ${durStr}?`,
        null,
        { seconds: intent.seconds }
      );
      return;
    }

    // Extend timer (10s confirmation)
    if (intent && typeof intent === 'object' && intent.type === 'extend_timer') {
      const durStr = formatSpokenDuration(intent.seconds * 1000);
      openCmdConfirmModal(
        'extend_timer',
        `Add ${durStr} to the timer?`,
        `Do you want to add ${durStr} to the timer?`,
        null,
        { seconds: intent.seconds }
      );
      return;
    }

    // Change single time announcement interval
    if (intent && typeof intent === 'object' && intent.type === 'interval_update') {
      if (intent.seconds > 0) {
        openIntervalConfirmation(intent.seconds);
      } else {
        openIntervalWizardValueStep();
      }
      return;
    }

    // Live Task Management Voice Commands
    if (intent && typeof intent === 'object') {
      if (intent.type === 'add_task') {
        const cleanTitle = capitalizeFirst(intent.title);
        const refTask = intent.targetRef ? findTaskBySpokenRef(intent.targetRef) : null;
        const estMin = intent.estMinutes || null;
        const dueBy = intent.dueBy || null;
        let pos = intent.position || 'end';
        // Smart urgent placement: if dueBy is earlier than current tasks, offer to put it first!
        if (!refTask && pos === 'end' && dueBy) {
          const newDueMs = getDueByEpochMs(dueBy);
          const firstDue = getRemainingTasks().find((t) => t.dueBy);
          if (newDueMs && (!firstDue || newDueMs < getDueByEpochMs(firstDue.dueBy))) {
            pos = 'first';
          }
        }
        const posDesc = refTask ? ` ${pos} ${refTask.title}` : pos === 'first' ? ' first' : '';
        const timeDesc = [
          estMin ? `for ${formatEstMinutes(estMin)}` : '',
          dueBy ? `due by ${formatDueByDisplay(dueBy)}` : '',
        ].filter(Boolean).join(' ');
        const suffix = timeDesc ? ` (${timeDesc})` : '';
        openCmdConfirmModal(
          'add_task',
          `Add task "${cleanTitle}"${suffix}${posDesc}?`,
          `Do you want to add task ${cleanTitle}${timeDesc ? ' ' + timeDesc : ''}${posDesc}?`,
          null,
          {
            title: cleanTitle,
            position: pos,
            targetId: refTask ? refTask.id : null,
            estMinutes: estMin,
            dueBy,
          }
        );
        return;
      }

      if (intent.type === 'set_task_time') {
        const task =
          !intent.targetRef || /^current|this|active$/i.test(intent.targetRef)
            ? getCurrentActiveTask()
            : findTaskBySpokenRef(intent.targetRef);
        if (!task) {
          announce(`I could not find a task matching ${intent.targetRef || 'current'}.`, { interrupt: true, icon: '⚠️' });
          return;
        }
        let nextEst = task.estMinutes || null;
        if (intent.clearEst) nextEst = null;
        else if (intent.estMinutes) nextEst = intent.estMinutes;
        else if (typeof intent.deltaMinutes === 'number') {
          nextEst = Math.max(1, (task.estMinutes || 0) + intent.deltaMinutes);
        }
        const nextDue = intent.clearDue ? null : intent.dueBy !== null ? intent.dueBy : task.dueBy || null;
        const changes = [];
        if (intent.clearEst) changes.push('remove side time');
        else if (nextEst !== (task.estMinutes || null)) changes.push(`set side time to ${formatEstMinutes(nextEst)}`);
        if (intent.clearDue) changes.push('remove deadline');
        else if (nextDue !== (task.dueBy || null)) changes.push(`set deadline to ${formatDueByDisplay(nextDue)}`);
        const desc = changes.join(' and ') || 'update time';
        openCmdConfirmModal(
          'set_task_time',
          `${capitalizeFirst(desc)} on "${task.title}"?`,
          `Do you want to ${desc} on ${task.title}?`,
          task.id,
          { estMinutes: nextEst, dueBy: nextDue }
        );
        return;
      }

      if (intent.type === 'delete_task') {
        const task = findTaskBySpokenRef(intent.targetRef);
        if (!task) {
          announce(`I could not find a task matching ${intent.targetRef}.`, { interrupt: true, icon: '⚠️' });
          return;
        }
        openCmdConfirmModal(
          'delete_task',
          `Delete task "${task.title}"?`,
          `Do you want to delete task ${task.title}?`,
          task.id
        );
        return;
      }

      if (intent.type === 'edit_task') {
        const task = findTaskBySpokenRef(intent.targetRef);
        if (!task) {
          announce(`I could not find a task matching ${intent.targetRef}.`, { interrupt: true, icon: '⚠️' });
          return;
        }
        const newTitle = capitalizeFirst(intent.newTitle);
        openCmdConfirmModal(
          'edit_task',
          `Rename "${task.title}" to "${newTitle}"?`,
          `Do you want to rename ${task.title} to ${newTitle}?`,
          task.id,
          { newTitle }
        );
        return;
      }

      if (intent.type === 'move_task') {
        const source = findTaskBySpokenRef(intent.sourceRef);
        if (!source) {
          announce(`I could not find a task matching ${intent.sourceRef}.`, { interrupt: true, icon: '⚠️' });
          return;
        }
        if (intent.position === 'first') {
          openCmdConfirmModal(
            'move_task',
            `Move "${source.title}" to the top?`,
            `Do you want to move ${source.title} to first?`,
            source.id,
            { position: 'first' }
          );
          return;
        }
        const target = findTaskBySpokenRef(intent.targetRef);
        if (!target || target.id === source.id) {
          announce(`I could not find the target task ${intent.targetRef}.`, { interrupt: true, icon: '⚠️' });
          return;
        }
        openCmdConfirmModal(
          'move_task',
          `Move "${source.title}" ${intent.position} "${target.title}"?`,
          `Do you want to move ${source.title} ${intent.position} ${target.title}?`,
          source.id,
          { position: intent.position, targetId: target.id }
        );
        return;
      }

      if (intent.type === 'shuffle_tasks') {
        openCmdConfirmModal(
          'shuffle_tasks',
          'Shuffle the order of your remaining tasks?',
          'Do you want to shuffle your remaining tasks?'
        );
      }
    }
  }

  function capitalizeFirst(str) {
    const clean = (str || '').trim();
    if (!clean) return '';
    return clean.charAt(0).toUpperCase() + clean.slice(1);
  }

  // =========================================================================
  // Live Timer Adjustments (Interval, Extend Time, Snooze)
  // =========================================================================
  function computeNextAlignedAnnounceMs(elapsedMs) {
    if (!state.timeIntervalSeconds || state.timeIntervalSeconds <= 0 || !state.totalMs) return 0;
    const stepSec = state.timeIntervalSeconds;
    if (state.announceTarget === 'deadline') {
      const nowMs = Date.now();
      const nextDl = (state.tasks || [])
        .filter((t) => !t.completed && !t.skippedByOr && t.dueBy)
        .map((t) => ({ dueMs: getDueByEpochMs(t.dueBy) }))
        .filter((g) => g.dueMs && g.dueMs > nowMs)
        .sort((a, b) => a.dueMs - b.dueMs)[0];
      if (nextDl) {
        const remToDlSec = (nextDl.dueMs - nowMs) / 1000;
        const nextRemSec = Math.floor((remToDlSec - 0.5) / stepSec) * stepSec;
        if (nextRemSec > 0) {
          const waitMs = nextDl.dueMs - nextRemSec * 1000 - nowMs;
          if (waitMs > 500) return elapsedMs + waitMs;
        }
      }
    }
    const remMsForAlign =
      state.status === 'running' && isClockBasedSession() && state.pinnedEndEpochMs > 0
        ? Math.max(0, state.pinnedEndEpochMs - Date.now())
        : Math.max(0, state.totalMs - elapsedMs);
    const remSec = remMsForAlign / 1000;
    const nextRemSec = Math.floor((remSec - 0.5) / stepSec) * stepSec;
    if (nextRemSec <= 0) return state.totalMs;
    return elapsedMs + Math.max(0, remMsForAlign - nextRemSec * 1000);
  }

  function applyLiveIntervalUpdate(newSeconds, { speak = true } = {}) {
    if (!newSeconds || newSeconds <= 0) return;
    const elapsedMs = getCurrentElapsedMs();
    if (state.status === 'running' && isClockBasedSession() && state.pinnedEndEpochMs > 0) {
      const syncedTotalMs = elapsedMs + Math.max(0, state.pinnedEndEpochMs - Date.now());
      if (Math.abs(syncedTotalMs - state.totalMs) > 2000) {
        state.totalMs = syncedTotalMs;
        state.totalSeconds = Math.max(1, Math.round(syncedTotalMs / 1000));
      }
    }
    state.timeIntervalSeconds = newSeconds;
    state.nextTimeAnnounceMs = computeNextAlignedAnnounceMs(elapsedMs);
    setHmsInputs(el.timeIntHoursInput, el.timeIntMinutesInput, el.timeIntSecondsInput, newSeconds);
    setHmsInputs(el.liveTimeIntHours, el.liveTimeIntMinutes, el.liveTimeIntSeconds, newSeconds);
    prefetchUpcomingFocusAnnouncements();
    if (speak) {
      announce(`Done! The time announcement interval is now set to ${formatSpokenDuration(newSeconds * 1000)}.`, {
        interrupt: true,
        icon: '⏱️',
      });
    } else {
      showToast(`Time announcement interval set to ${formatSpokenDuration(newSeconds * 1000)}.`, '⏱️');
    }
  }

  function applyReduceTimer(reduceSeconds) {
    if (!reduceSeconds || reduceSeconds <= 0) return;
    const elapsedMs = getCurrentElapsedMs();
    const remainingMs = Math.max(0, state.totalMs - elapsedMs);
    const minKeepMs = 5000;
    if (remainingMs <= minKeepMs) {
      announce("Your timer is almost finished. Say end timer if you want to finish now.", { interrupt: true, icon: '⏱️' });
      return;
    }
    const maxReducibleSec = Math.floor((remainingMs - minKeepMs) / 1000);
    if (reduceSeconds > maxReducibleSec) {
      const remStr = formatJerryDuration(remainingMs);
      showToast(`Only ${remStr} left — cannot reduce by ${formatSpokenDuration(reduceSeconds * 1000)}.`, '⚠️');
      announce(`You only have ${remStr} remaining, so I can't reduce by ${formatSpokenDuration(reduceSeconds * 1000)}.`, {
        interrupt: true,
        icon: '⚠️',
      });
      return;
    }
    state.totalSeconds = Math.max(1, state.totalSeconds - reduceSeconds);
    state.totalMs = Math.max(elapsedMs + minKeepMs, state.totalMs - reduceSeconds * 1000);
    if (state.pinnedEndEpochMs > 0) state.pinnedEndEpochMs -= reduceSeconds * 1000;
    if (elapsedMs >= state.totalMs / 2) state.halfwayAnnounced = true;
    if (state.totalMs - elapsedMs <= 60000) state.finalMinuteAnnounced = true;
    state.nextTimeAnnounceMs = computeNextAlignedAnnounceMs(elapsedMs);
    updateFocusUI();
    updateFocusPaceUI(elapsedMs);
    prefetchUpcomingFocusAnnouncements();
    saveActiveSessionSnapshot();
    const newEndStr = getProjectedEndTimeString();
    announce(
      `Done! Reduced timer by ${formatSpokenDuration(reduceSeconds * 1000)}. Your timer will now end at ${newEndStr}.`,
      { interrupt: true, icon: '➖' }
    );
  }

  function applyExtendTimer(addSeconds) {
    if (!addSeconds || addSeconds <= 0) return;
    state.totalSeconds += addSeconds;
    state.totalMs += addSeconds * 1000;
    if (state.pinnedEndEpochMs > 0) state.pinnedEndEpochMs += addSeconds * 1000;
    const elapsedMs = getCurrentElapsedMs();
    if (elapsedMs < state.totalMs / 2) state.halfwayAnnounced = false;
    if (state.totalMs - elapsedMs > 60000) state.finalMinuteAnnounced = false;
    state.nextTimeAnnounceMs = computeNextAlignedAnnounceMs(elapsedMs);
    updateFocusUI();
    updateFocusPaceUI(elapsedMs);
    prefetchUpcomingFocusAnnouncements();
    saveActiveSessionSnapshot();
    const newEndStr = getProjectedEndTimeString();
    announce(
      `Done! Added ${formatSpokenDuration(addSeconds * 1000)}. Your timer will now end at ${newEndStr}.`,
      { interrupt: true, icon: '➕' }
    );
  }

  function getRemainingAnnouncementsCount() {
    if (state.status === 'idle' || state.timeIntervalSeconds <= 0) return 0;
    const stepMs = state.timeIntervalSeconds * 1000;
    const endCutoff = state.totalMs - 1000;
    if (state.nextTimeAnnounceMs >= endCutoff) return 0;
    return Math.floor((endCutoff - state.nextTimeAnnounceMs) / stepMs) + 1;
  }

  function applySnoozeCount(requestedCount, { speak = true } = {}) {
    const left = getRemainingAnnouncementsCount();
    if (left <= 0) {
      if (speak) {
        announce('There are no more scheduled announcements left to snooze.', { interrupt: true, icon: '🔔' });
      } else {
        showToast('No scheduled announcements left to snooze.', '🔔');
      }
      return;
    }
    const actual = Math.min(requestedCount, left);
    state.snoozedCount = actual;
    updateSnoozeUI();

    if (actual >= left) {
      const phrase = left === 1 ? 'the last remaining announcement' : `all ${left} remaining announcements`;
      if (speak) {
        announce(`Got it, snoozed ${phrase}.`, { interrupt: true, icon: '🔕' });
      } else {
        showToast(`Snoozed ${phrase}.`, '🔕');
      }
    } else {
      const remainingAfter = left - actual;
      const skipPhrase = actual === 1 ? 'the next announcement' : `the next ${actual} announcements`;
      const stillPhrase = remainingAfter === 1 ? '1 will still play' : `${remainingAfter} will still play`;
      if (speak) {
        announce(`Got it, skipping ${skipPhrase}. ${stillPhrase} after that.`, { interrupt: true, icon: '🔕' });
      } else {
        showToast(`Skipping ${skipPhrase}.`, '🔕');
      }
    }
  }

  function updateSnoozeUI() {
    const left = getRemainingAnnouncementsCount();
    if (el.remainingAnnouncementsHint) {
      el.remainingAnnouncementsHint.textContent = `${left} left`;
    }
    if (state.snoozedCount > 0) {
      el.focusSnoozeBadge.textContent = `Snoozed: ${state.snoozedCount} left`;
      el.focusSnoozeBadge.classList.remove('hidden');
      el.snoozeStatusText.textContent = `Skipping the next ${state.snoozedCount} of ${left} remaining ${left === 1 ? 'announcement' : 'announcements'
        }.`;
      el.snoozeStatusText.classList.remove('hidden');
      el.unsnoozeAllBtn.classList.remove('hidden');
    } else {
      el.focusSnoozeBadge.classList.add('hidden');
      el.snoozeStatusText.classList.add('hidden');
      el.unsnoozeAllBtn.classList.add('hidden');
    }
  }

  // =========================================================================
  // Modal 2: Voice Interval Value Prompt (10s AFTER Speaking + Barge-In)
  // =========================================================================
  function openIntervalConfirmation(newSeconds) {
    const currentStr = formatSpokenDuration(state.timeIntervalSeconds * 1000);
    const newStr = formatSpokenDuration(newSeconds * 1000);
    const displayBody = `Update time announcement interval to ${newStr}? (Currently ${currentStr})`;
    const spokenPrompt = `Do you want to update the time announcement interval to ${newStr}, which is currently ${currentStr}?`;
    openCmdConfirmModal('update_interval', displayBody, spokenPrompt, null, { seconds: newSeconds });
  }

  function openIntervalWizardValueStep() {
    resetNoelSession();
    closeIntervalWizard();
    state.intervalWizardOpen = true;
    state.intervalWizardRemainingSec = CMD_CONFIRM_TIMEOUT_SEC;

    const currentStr = formatSpokenDuration(state.timeIntervalSeconds * 1000);
    el.intervalVoiceBody.textContent = `Currently set to ${currentStr}. What would you like to set it to?`;
    setHmsInputs(el.wizardHoursInput, el.wizardMinutesInput, el.wizardSecondsInput, state.timeIntervalSeconds);
    el.intervalVoiceCountdownBadge.textContent = `${CMD_CONFIRM_TIMEOUT_SEC}s left`;
    el.intervalVoiceSecondsText.textContent = String(CMD_CONFIRM_TIMEOUT_SEC);
    el.intervalVoiceTimerFill.style.width = '100%';
    el.intervalVoiceModal.classList.remove('hidden');
    playSoftChime();

    const startCountdown = () => {
      if (!state.intervalWizardOpen) return;
      clearInterval(state.intervalWizardTickHandle);
      const startEpoch = Date.now();
      state.intervalWizardTickHandle = setInterval(() => {
        const passedSec = (Date.now() - startEpoch) / 1000;
        const left = Math.max(0, CMD_CONFIRM_TIMEOUT_SEC - passedSec);
        state.intervalWizardRemainingSec = left;
        el.intervalVoiceCountdownBadge.textContent = `${Math.ceil(left)}s left`;
        el.intervalVoiceSecondsText.textContent = String(Math.ceil(left));
        el.intervalVoiceTimerFill.style.width = `${(left / CMD_CONFIRM_TIMEOUT_SEC) * 100}%`;
        if (left <= 0) cancelIntervalWizard(true);
      }, 150);
    };

    // Start listening right away for barge-in!
    if (state.micMode) {
      setSystemAudioDucked(true, 'listening');
      el.intervalVoiceListenBar.classList.remove('hidden');
      startIntervalValueRecognition();
    } else {
      el.intervalVoiceListenBar.classList.add('hidden');
    }

    const promptText = `The time announcement interval is currently set to ${currentStr}. What would you like to set it to?`;
    if (state.voiceMode) {
      speakText(promptText, { interrupt: true }).then(() => {
        if (state.intervalWizardOpen) startCountdown();
      });
    } else {
      startCountdown();
    }
  }

  function closeIntervalWizard() {
    state.intervalWizardOpen = false;
    clearInterval(state.intervalWizardTickHandle);
    stopVoiceRecognition();
    setSystemAudioDucked(false, 'listening');
    el.intervalVoiceModal.classList.add('hidden');
  }

  function cancelIntervalWizard(isTimeout = false) {
    if (!state.intervalWizardOpen) return;
    closeIntervalWizard();
    stopSpeaking({ clearQueue: false });
    const msg = isTimeout ? 'No response received. Continuing as is.' : 'Cancelled. Continuing as is.';
    announce(msg, { interrupt: true, icon: '↩️' });
  }

  function handleIntervalValueProvided(newSeconds) {
    if (!state.intervalWizardOpen) return;
    if (!newSeconds || newSeconds <= 0) {
      showToast('Please provide a duration greater than 0 seconds.', '⚠️');
      return;
    }
    closeIntervalWizard();
    stopSpeaking({ clearQueue: false });
    openIntervalConfirmation(newSeconds);
  }

  function startIntervalValueRecognition() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) return;

    stopVoiceRecognition();
    const recognition = new SpeechRec();
    recognition.lang = 'en-US';
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 5;

    state.recognition = recognition;
    state.recognitionActive = true;
    el.intervalVoiceListenStatus.textContent = 'Listening for a duration (hours, minutes, seconds)...';

    let latestTranscript = '';

    recognition.onresult = (event) => {
      if (!state.intervalWizardOpen) return;
      let combined = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        combined += ' ' + event.results[i][0].transcript;
      }
      latestTranscript = combined.trim().toLowerCase();
      if (!latestTranscript) return;

      el.intervalVoiceListenStatus.textContent = `Heard: "${latestTranscript}"`;

      if (/\b(cancel|never mind|no)\b/.test(latestTranscript)) {
        stopSpeaking({ clearQueue: false });
        cancelIntervalWizard(false);
        return;
      }

      const isFinal = event.results[event.results.length - 1].isFinal;
      const secs = parseSpokenDurationSeconds(latestTranscript, isFinal);
      if (secs > 0) {
        if (state.isSpeaking) stopSpeaking({ clearQueue: false });
        if (isFinal) {
          handleIntervalValueProvided(secs);
        }
      }
    };

    recognition.onend = () => {
      if (state.intervalWizardOpen) {
        const secs = parseSpokenDurationSeconds(latestTranscript, true);
        if (secs > 0) {
          handleIntervalValueProvided(secs);
          return;
        }
        if (state.micMode && state.recognitionActive) {
          try {
            recognition.start();
          } catch (_) { }
        }
      }
    };

    try {
      recognition.start();
    } catch (_) { }
  }

  // =========================================================================
  // Modal 1: 10-Second Yes/No Confirmation (Barge-In + Full 10s AFTER Prompt)
  // =========================================================================
  function openCmdConfirmModal(action, displayBody, spokenPrompt, taskId = null, payload = null) {
    if (state.status === 'idle') return;
    resetNoelSession();
    closeCmdConfirmModal();

    state.cmdConfirmOpen = true;
    state.cmdConfirmAction = action;
    state.cmdConfirmTaskId = taskId;
    state.cmdConfirmPayload = payload;
    state.cmdConfirmRemainingSec = CMD_CONFIRM_TIMEOUT_SEC;

    el.cmdConfirmBody.textContent = displayBody;
    if (el.cmdConfirmCountdownBadge) el.cmdConfirmCountdownBadge.textContent = `${CMD_CONFIRM_TIMEOUT_SEC}s left`;
    el.cmdConfirmSecondsText.textContent = String(CMD_CONFIRM_TIMEOUT_SEC);
    el.cmdConfirmTimerFill.style.width = '100%';
    el.cmdConfirmModal.classList.remove('hidden');
    playSoftChime();

    const startCountdown = () => {
      if (!state.cmdConfirmOpen) return;
      clearInterval(state.cmdConfirmTickHandle);
      const startEpoch = Date.now();
      state.cmdConfirmTickHandle = setInterval(() => {
        const passedSec = (Date.now() - startEpoch) / 1000;
        const left = Math.max(0, CMD_CONFIRM_TIMEOUT_SEC - passedSec);
        state.cmdConfirmRemainingSec = left;
        if (el.cmdConfirmCountdownBadge) el.cmdConfirmCountdownBadge.textContent = `${Math.ceil(left)}s left`;
        el.cmdConfirmSecondsText.textContent = String(Math.ceil(left));
        el.cmdConfirmTimerFill.style.width = `${(left / CMD_CONFIRM_TIMEOUT_SEC) * 100}%`;
        if (left <= 0) resolveCmdConfirm(false, true);
      }, 150);
    };

    // Start listening immediately for barge-in while Noel speaks!
    if (state.micMode) {
      setSystemAudioDucked(true, 'listening');
      startYesNoRecognition(
        el.cmdConfirmListenBar,
        el.cmdConfirmListenStatus,
        () => state.cmdConfirmOpen,
        (isYes) => {
          stopSpeaking({ clearQueue: false });
          resolveCmdConfirm(isYes, false);
        }
      );
    } else {
      el.cmdConfirmListenBar.classList.add('hidden');
    }

    if (state.voiceMode) {
      speakText(spokenPrompt, { interrupt: true }).then(() => {
        if (state.cmdConfirmOpen) startCountdown();
      });
    } else {
      sendDesktopNotification(displayBody);
      startCountdown();
    }
  }

  function closeCmdConfirmModal() {
    state.cmdConfirmOpen = false;
    state.cmdConfirmAction = null;
    state.cmdConfirmTaskId = null;
    state.cmdConfirmPayload = null;
    clearInterval(state.cmdConfirmTickHandle);
    stopVoiceRecognition();
    setSystemAudioDucked(false, 'listening');
    el.cmdConfirmModal.classList.add('hidden');
  }

  function resolveCmdConfirm(isYes, isTimeout = false) {
    if (!state.cmdConfirmOpen) return;

    const action = state.cmdConfirmAction;
    const taskId = state.cmdConfirmTaskId;
    const payload = state.cmdConfirmPayload;
    closeCmdConfirmModal();

    if (!isYes) {
      const msg = isTimeout ? 'No confirmation received. Continuing as is.' : 'Cancelled. Continuing as is.';
      announce(msg, { interrupt: true, icon: '↩️' });
      return;
    }

    if (action === 'update_interval' && payload) {
      applyLiveIntervalUpdate(payload.seconds);
      return;
    }

    if (action === 'extend_timer' && payload) {
      applyExtendTimer(payload.seconds);
      return;
    }

    if (action === 'reduce_timer' && payload) {
      applyReduceTimer(payload.seconds);
      return;
    }

    if (action === 'pause_for' && payload) {
      applyTimedPause(payload.seconds);
      return;
    }

    if (action === 'pause') {
      pauseTimer(true);
      return;
    }

    if (action === 'unsnooze_all') {
      state.snoozedCount = 0;
      updateSnoozeUI();
      announce('Done! All announcements are unsnoozed.', { interrupt: true, icon: '🔔' });
      return;
    }

    if (action === 'snooze' && payload) {
      applySnoozeCount(payload.count);
      return;
    }

    if (action === 'continue') {
      resumeTimer();
      return;
    }

    if (action === 'end') {
      finishTimerSession(true, 'The timer has ended.');
      return;
    }

    if (action === 'complete_all') {
      state.tasks.forEach((t) => {
        t.completed = true;
      });
      saveTasks();
      renderLiveTaskList();
      updateFocusTaskCard();
      openAllDoneChoiceModal();
      return;
    }

    if (action === 'complete_current') {
      completeTaskById(taskId);
      return;
    }

    if (action === 'add_task' && payload) {
      if (payload.dueBy && isDueByInPast(payload.dueBy)) {
        announce(`Deadline ${formatDueByDisplay(payload.dueBy)} has already passed. Please choose a future time.`, { interrupt: true, icon: '⚠️' });
        return;
      }
      if (payload.dueBy && isDueByAfterMainDeadline(payload.dueBy)) {
        const mainStr = formatMainDeadlineDisplay();
        announce(`Deadline ${formatDueByDisplay(payload.dueBy)} is after your main timer end time (${mainStr}). Please choose an earlier time.`, { interrupt: true, icon: '⚠️' });
        return;
      }
      const newTask = {
        id: `task_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        title: payload.title,
        completed: false,
        estMinutes: payload.estMinutes || null,
        dueBy: payload.dueBy || null,
        spentMs: 0,
      };
      if (payload.position === 'first') {
        state.tasks.unshift(newTask);
      } else if (payload.targetId) {
        const idx = state.tasks.findIndex((t) => t.id === payload.targetId);
        if (idx !== -1) {
          state.tasks.splice(payload.position === 'before' ? idx : idx + 1, 0, newTask);
        } else {
          state.tasks.push(newTask);
        }
      } else {
        state.tasks.push(newTask);
      }
      saveTasks();
      renderLiveTaskList();
      updateFocusTaskCard();
      if (!offerExtendIfTasksExceedTimer()) {
        announce(`Done! Added task ${newTask.title}.`, { interrupt: true, icon: '➕' });
      }
      return;
    }

    if (action === 'set_task_time' && payload) {
      const target = state.tasks.find((t) => t.id === taskId);
      if (target) {
        target.estMinutes = payload.estMinutes || null;
        if (payload.dueBy && isDueByInPast(payload.dueBy)) {
          announce(`Deadline ${formatDueByDisplay(payload.dueBy)} has already passed. Please choose a future time.`, { interrupt: true, icon: '⚠️' });
          return;
        }
        if (payload.dueBy && isDueByAfterMainDeadline(payload.dueBy)) {
          const mainStr = formatMainDeadlineDisplay();
          announce(`Deadline ${formatDueByDisplay(payload.dueBy)} is after your main timer end time (${mainStr}). Please choose an earlier time.`, { interrupt: true, icon: '⚠️' });
          return;
        }
        target.dueBy = payload.dueBy || null;
        target.notifiedOvertime = false;
        target.notifiedBehindTimer = false;
        target.notifiedDeadlineSoon = false;
        target.notifiedDomino = false;
        saveTasks();
        renderTasks();
        renderLiveTaskList();
        updateFocusTaskCard();
        if (!offerExtendIfTasksExceedTimer()) {
          announce(`Updated time for ${target.title}.`, { interrupt: true, icon: '⏱️' });
        }
      }
      return;
    }

    if (action === 'delete_task') {
      const target = state.tasks.find((t) => t.id === taskId);
      if (target) {
        state.tasks = state.tasks.filter((t) => t.id !== taskId);
        saveTasks();
        renderLiveTaskList();
        updateFocusTaskCard();
        announce(`Done! Deleted task ${target.title}.`, { interrupt: true, icon: '🗑️' });
      }
      return;
    }

    if (action === 'edit_task' && payload) {
      const target = state.tasks.find((t) => t.id === taskId);
      if (target) {
        target.title = payload.newTitle;
        saveTasks();
        renderLiveTaskList();
        updateFocusTaskCard();
        announce(`Done! Renamed task to ${payload.newTitle}.`, { interrupt: true, icon: '✏️' });
      }
      return;
    }

    if (action === 'move_task' && payload) {
      const fromIdx = state.tasks.findIndex((t) => t.id === taskId);
      if (fromIdx !== -1) {
        const [moved] = state.tasks.splice(fromIdx, 1);
        if (payload.position === 'first') {
          const firstIncompleteIdx = state.tasks.findIndex((t) => !t.completed);
          state.tasks.splice(firstIncompleteIdx === -1 ? 0 : firstIncompleteIdx, 0, moved);
        } else if (payload.targetId) {
          const targetIdx = state.tasks.findIndex((t) => t.id === payload.targetId);
          if (targetIdx !== -1) {
            state.tasks.splice(payload.position === 'before' ? targetIdx : targetIdx + 1, 0, moved);
          } else {
            state.tasks.push(moved);
          }
        }
        saveTasks();
        renderLiveTaskList();
        updateFocusTaskCard();
        announce(`Done! Moved ${moved.title}.`, { interrupt: true, icon: '🔀' });
      }
      return;
    }

    if (action === 'shuffle_tasks') {
      const completed = state.tasks.filter((t) => t.completed);
      const remaining = state.tasks.filter((t) => !t.completed);
      for (let i = remaining.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [remaining[i], remaining[j]] = [remaining[j], remaining[i]];
      }
      state.tasks = [...completed, ...remaining];
      saveTasks();
      renderLiveTaskList();
      updateFocusTaskCard();
      const active = getCurrentActiveTask();
      announce(
        active ? `Done! Remaining tasks shuffled. Current task: ${active.title}.` : 'Remaining tasks shuffled.',
        { interrupt: true, icon: '🔀' }
      );
    }
  }

  function markTaskCompleted(task, options = {}) {
    if (!task) return false;
    const now = Date.now();
    const elapsed = getCurrentElapsedMs();

    // Find the most recent completed task's end time as a fallback start anchor
    const prevDone = (state.tasks || [])
      .filter((x) => x.completed && x.id !== task.id && !x.isParallelRunner)
      .sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0))[0];

    const fallbackStartEpoch = prevDone?.completedAtEpochMs || prevDone?.completedAt || state.sessionOriginEpochMs || state.runStartEpochMs || now;
    const fallbackStartElapsed = prevDone?.completedAtElapsedMs != null ? prevDone.completedAtElapsedMs : 0;

    if (!task.startedAtEpochMs) {
      task.startedAtEpochMs = fallbackStartEpoch;
    }
    if (task.startedAtElapsedMs == null) {
      task.startedAtElapsedMs = fallbackStartElapsed;
    }

    const wallElapsedOnTask = Math.max(0, elapsed - task.startedAtElapsedMs);
    task.spentMs = Math.max(task.spentMs || 0, wallElapsedOnTask);
    task.completed = true;
    task.completedAt = now;
    task.completedAtEpochMs = now;
    task.completedAtElapsedMs = elapsed;

    const curIdx = state.tasks.indexOf(task);
    if (curIdx !== -1) {
      state.tasks.splice(curIdx, 1);
      state.tasks.push(task);
    }

    if (state.announcementTaskId === task.id) {
      state.announcementTaskId = getCurrentActiveTask()?.id || null;
    }

    // Anchor the next active task's start time to right now so its bar stays fixed
    const nextActive = getCurrentActiveTask();
    if (nextActive && !nextActive.isParallelRunner) {
      if (!nextActive.startedAtEpochMs) nextActive.startedAtEpochMs = now;
      if (nextActive.startedAtElapsedMs == null) nextActive.startedAtElapsedMs = elapsed;
    }

    saveTasks();
    saveActiveSessionSnapshot();
    _lastFocusTimelineKey = '';
    renderTasks();
    renderLiveTaskList();
    renderParallelStrip();
    updateFocusTaskCard();
    try { updateFocusPaceUI(elapsed); } catch (_) { }

    if (options.announceResult) {
      let earlyMsg = '';
      if (task.estMinutes && task.spentMs > 0) {
        const estMs = task.estMinutes * 60000;
        const savedMin = Math.round((estMs - task.spentMs) / 60000);
        if (savedMin >= 2) {
          earlyMsg = ` Nice work, you finished ${savedMin} minutes early.`;
        }
      }
      const rem = getRemainingTasks();
      if (rem.length > 0) {
        const countPhrase = rem.length === 1 ? '1 task left.' : `${rem.length} tasks left.`;
        announce(`Done!${earlyMsg} ${countPhrase} Current task: ${rem[0].title}.`, { interrupt: true, icon: '✅' });
        prefetchSpeech(`Have you completed ${rem[0].title}?`);
      } else {
        openAllDoneChoiceModal();
      }
    }
    return true;
  }

  function reopenTask(task) {
    if (!task) return false;
    task.completed = false;
    task._reopenedManually = true;
    task.completedAt = null;
    task.completedAtEpochMs = null;
    task.completedAtElapsedMs = null;
    task.isParallelRunner = false;
    const curIdx = state.tasks.indexOf(task);
    if (curIdx !== -1) {
      state.tasks.splice(curIdx, 1);
      const firstDoneIdx = state.tasks.findIndex((x) => x.completed);
      if (firstDoneIdx === -1) state.tasks.push(task);
      else state.tasks.splice(firstDoneIdx, 0, task);
    }
    if (Array.isArray(state.parallelTaskIds)) {
      state.parallelTaskIds = state.parallelTaskIds.filter((id) => id !== task.id);
    }
    saveTasks();
    saveActiveSessionSnapshot();
    _lastFocusTimelineKey = '';
    renderTasks();
    renderLiveTaskList();
    renderParallelStrip();
    updateFocusTaskCard();
    try { updateFocusPaceUI(getCurrentElapsedMs()); } catch (_) { }
    return true;
  }

  function completeTaskById(taskId) {
    const task = state.tasks.find((t) => t.id === taskId) || getCurrentActiveTask();
    if (!task || task.completed) return false;
    return markTaskCompleted(task, { announceResult: true });
  }

  // =========================================================================
  // Modal 3: All Tasks Completed Choice (Keep Running vs Stop Now)
  // =========================================================================
  function openAllDoneChoiceModal() {
    resetNoelSession();
    closeAllDoneChoiceModal();

    state.allDoneOpen = true;
    state.allDoneRemainingSec = ALL_DONE_TIMEOUT_SEC;
    el.allDoneCountdownBadge.textContent = `${ALL_DONE_TIMEOUT_SEC}s left`;
    el.allDoneChoiceModal.classList.remove('hidden');
    playSoftChime();

    const startCountdown = () => {
      if (!state.allDoneOpen) return;
      clearInterval(state.allDoneTickHandle);
      const startEpoch = Date.now();
      state.allDoneTickHandle = setInterval(() => {
        const passedSec = (Date.now() - startEpoch) / 1000;
        const left = Math.max(0, ALL_DONE_TIMEOUT_SEC - passedSec);
        state.allDoneRemainingSec = left;
        el.allDoneCountdownBadge.textContent = `${Math.ceil(left)}s left`;
        if (left <= 0) resolveAllDoneChoice(false);
      }, 200);
    };

    if (state.micMode) {
      setSystemAudioDucked(true, 'listening');
      el.allDoneListenBar.classList.remove('hidden');
      startStopOrContinueRecognition();
    } else {
      el.allDoneListenBar.classList.add('hidden');
    }

    const promptText =
      'All the tasks are done and you are good to go! Would you like to continue running the timer until the end, or stop it now?';
    if (state.voiceMode) {
      speakText(promptText, { interrupt: true }).then(() => {
        if (state.allDoneOpen) startCountdown();
      });
    } else {
      sendDesktopNotification(promptText);
      startCountdown();
    }
  }

  function closeAllDoneChoiceModal() {
    state.allDoneOpen = false;
    clearInterval(state.allDoneTickHandle);
    stopVoiceRecognition();
    setSystemAudioDucked(false, 'listening');
    el.allDoneChoiceModal.classList.add('hidden');
  }

  function resolveAllDoneChoice(shouldStop) {
    if (!state.allDoneOpen) return;
    closeAllDoneChoiceModal();
    stopSpeaking({ clearQueue: false });

    if (shouldStop) {
      finishTimerSession(true, 'Stopping the timer now.');
    } else {
      announce('Got it, continuing the timer with time updates only.', { interrupt: true, icon: '⏱️' });
    }
  }

  function startStopOrContinueRecognition() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) return;

    stopVoiceRecognition();
    const recognition = new SpeechRec();
    recognition.lang = 'en-US';
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 5;

    state.recognition = recognition;
    state.recognitionActive = true;
    el.allDoneListenStatus.textContent = 'Listening...';

    recognition.onresult = (event) => {
      if (!state.allDoneOpen) return;
      let combined = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        combined += ' ' + event.results[i][0].transcript;
      }
      const text = combined.trim().toLowerCase();
      if (!text) return;

      // Guard against own speaker echo
      if (state.isSpeaking && text.includes('all the tasks are done')) return;
      el.allDoneListenStatus.textContent = `Heard: "${text}"`;

      if (/\b(stop|end|finish|quit)\b/.test(text)) {
        resolveAllDoneChoice(true);
      } else if (/\b(continue|keep running|keep going|run|let it run)\b/.test(text)) {
        resolveAllDoneChoice(false);
      }
    };

    recognition.onend = () => {
      if (state.allDoneOpen && state.micMode && state.recognitionActive) {
        try {
          recognition.start();
        } catch (_) { }
      }
    };

    try {
      recognition.start();
    } catch (_) { }
  }

  // =========================================================================
  // Shared Yes/No Speech Recognition Helper (Barge-In Enabled)
  // =========================================================================
  function startYesNoRecognition(barEl, statusEl, isStillOpenFn, onAnswerFn) {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      barEl.classList.remove('hidden');
      statusEl.textContent = 'Voice input unavailable. Click Yes or No below.';
      return;
    }

    stopVoiceRecognition();

    const recognition = new SpeechRec();
    recognition.lang = 'en-US';
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 5;

    state.recognition = recognition;
    state.recognitionActive = true;

    barEl.classList.remove('hidden');
    statusEl.textContent = 'Listening...';

    recognition.onresult = (event) => {
      if (!isStillOpenFn()) return;
      const candidates = collectTranscriptCandidates(event);
      if (candidates.length === 0) return;
      statusEl.textContent = `Heard: "${candidates[0]}"`;

      for (const cand of candidates) {
        const text = cand.toLowerCase();
        if (/\b(yes|yeah|yep|yup|sure|confirm|go ahead|correct|do it)\b/.test(text)) {
          onAnswerFn(true);
          return;
        }
        if (/\b(no|nope|nah|cancel|never mind|negative)\b/.test(text)) {
          onAnswerFn(false);
          return;
        }
      }
    };

    recognition.onerror = (event) => {
      if (!isStillOpenFn()) return;
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        statusEl.textContent = 'Microphone permission denied. Click Yes or No below.';
        state.recognitionActive = false;
      }
    };

    recognition.onend = () => {
      if (isStillOpenFn() && state.micMode && state.recognitionActive) {
        try {
          recognition.start();
        } catch (_) { }
      }
    };

    try {
      recognition.start();
    } catch (_) { }
  }

  function stopVoiceRecognition() {
    state.recognitionActive = false;
    if (state.recognition) {
      try {
        state.recognition.onend = null;
        state.recognition.abort();
      } catch (_) { }
      state.recognition = null;
    }
  }

  // =========================================================================
  // Task List Rendering (Both Step 2 and Live Tasks Popover)
  // =========================================================================
  // =========================================================================
  // Task Side-Time, Clock Deadlines, Projected Schedule & Domino Engine
  // =========================================================================
  function formatEstMinutes(mins) {
    const m = Math.max(0, Math.round(mins || 0));
    if (m <= 0) return '';
    const h = Math.floor(m / 60);
    const rem = m % 60;
    if (h > 0 && rem > 0) return `${h}h ${rem}m`;
    if (h > 0) return `${h}h`;
    return `${rem}m`;
  }

  function formatDueByDisplay(hhmm, dueDate = null) {
    if (!hhmm || !/^\d{1,2}:\d{2}$/.test(hhmm)) return '';
    const [hRaw, mRaw] = hhmm.split(':').map((x) => parseInt(x, 10));
    const ampm = hRaw >= 12 ? 'PM' : 'AM';
    const h12 = hRaw % 12 || 12;
    const timeStr = `${h12}:${String(mRaw).padStart(2, '0')} ${ampm}`;
    if (dueDate) {
      const lbl = formatEndDatePillLabel(dueDate);
      if (lbl && lbl !== 'Today') return `${lbl}, ${timeStr}`;
    }
    return timeStr;
  }

  // Computes exact epoch ms for "HH:MM" (and optional YYYY-MM-DD dueDate) in state.timezone
  function getDueByEpochMs(hhmm, dueDate = null) {
    if (!hhmm || !/^\d{1,2}:\d{2}$/.test(hhmm)) return null;
    try {
      const [targetH, targetM] = hhmm.split(':').map((x) => parseInt(x, 10));
      if (dueDate) {
        const d = parseLocalDateKey(dueDate);
        if (d) {
          d.setHours(targetH, targetM, 0, 0);
          return d.getTime();
        }
      }
      const now = new Date();
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: state.timezone,
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }).formatToParts(now);
      const curH = parseInt(parts.find((p) => p.type === 'hour')?.value || '0', 10) % 24;
      const curM = parseInt(parts.find((p) => p.type === 'minute')?.value || '0', 10);
      const curS = parseInt(parts.find((p) => p.type === 'second')?.value || '0', 10);
      let diffSec = (targetH * 3600 + targetM * 60) - (curH * 3600 + curM * 60 + curS);
      // If more than 6 hours in the past, assume next day (e.g. 00:30 when it's 23:45)
      if (diffSec < -6 * 3600) diffSec += 24 * 3600;
      return now.getTime() + diffSec * 1000;
    } catch (_) {
      return null;
    }
  }

  function isDueByInPast(hhmm, dueDate = null) {
    if (!hhmm) return false;
    const ms = getDueByEpochMs(hhmm, dueDate);
    return ms !== null && ms <= Date.now() + 5000;
  }

  function getMainDeadlineEpochMs() {
    if (state.status === 'running' && state.totalMs > 0) {
      return Date.now() + Math.max(0, state.totalMs - getCurrentElapsedMs());
    }
    if (state.status === 'paused' && state.totalMs > 0) {
      return Date.now() + Math.max(0, state.totalMs - state.elapsedBeforePauseMs);
    }
    if (state.pinnedEndEpochMs > 0) {
      return state.pinnedEndEpochMs;
    }
    if (state.totalSeconds > 0) {
      return Date.now() + state.totalSeconds * 1000;
    }
    return null;
  }

  function formatMainDeadlineDisplay() {
    const mainEndMs = getMainDeadlineEpochMs();
    if (!mainEndMs) return '';
    return formatTimeInZone(new Date(mainEndMs), state.timezone, false);
  }

  function isDueByAfterMainDeadline(hhmm, dueDate = null) {
    if (!hhmm) return false;
    const mainEndMs = getMainDeadlineEpochMs();
    if (!mainEndMs) return false;
    const dueMs = getDueByEpochMs(hhmm, dueDate);
    return dueMs !== null && dueMs > mainEndMs + 5000;
  }

  function computeTaskSchedule() {
    const remaining = getRemainingTasks();
    const now = Date.now();
    const isClockSession = isClockBasedSession() && state.pinnedEndEpochMs > 0;
    const remTimerMs = isClockSession
      ? Math.max(0, state.pinnedEndEpochMs - now)
      : state.status !== 'idle' && state.totalMs > 0
        ? Math.max(0, state.totalMs - getCurrentElapsedMs())
        : Math.max(0, (state.totalSeconds || 0) * 1000);

    let totalEstRemainingMs = 0;
    let openCount = 0;
    remaining.forEach((task, idx) => {
      const isPar = Boolean(task.isParallelRunner) || (idx > 0 && Array.isArray(state.parallelTaskIds) && state.parallelTaskIds.includes(task.id));
      if (isPar) return;
      const estMs = task.estMinutes ? task.estMinutes * 60000 : 0;
      if (estMs > 0) {
        const spentMs = task.spentMs || 0;
        totalEstRemainingMs += Math.max(0, estMs - (idx === 0 ? spentMs : 0));
      } else {
        openCount++;
      }
    });

    const flexPoolMs = Math.max(0, remTimerMs - totalEstRemainingMs);
    const flexPerOpenMs = openCount > 0 ? flexPoolMs / openCount : 0;
    const sessionEndMs = isClockSession
      ? state.pinnedEndEpochMs
      : (remTimerMs > 0 ? now + remTimerMs : null);

    // Partition remaining tasks into Checkpoint Gates (each task with a clock deadline closes a gate)
    const groups = [];
    let currentGroup = [];
    remaining.forEach((task, idx) => {
      const estMs = task.estMinutes ? task.estMinutes * 60000 : 0;
      const spentMs = task.spentMs || 0;
      const remEstMs = estMs > 0 ? Math.max(0, estMs - (idx === 0 ? spentMs : 0)) : 0;
      const rawDueMs = task.dueBy ? getDueByEpochMs(task.dueBy, task.dueDate || null) : null;
      const dueMs = rawDueMs !== null && rawDueMs > now ? rawDueMs : null;
      currentGroup.push({ task, idx, estMs, spentMs, remEstMs, dueMs, isFlexible: estMs === 0 && dueMs === null });
      if (dueMs !== null) {
        groups.push({ entries: currentGroup, targetEndMs: dueMs, isDeadlineGate: true, gateTask: task });
        currentGroup = [];
      }
    });
    if (currentGroup.length > 0) {
      groups.push({ entries: currentGroup, targetEndMs: sessionEndMs, isDeadlineGate: false, gateTask: null });
    }

    let cursorMs = now;
    const items = [];
    const gates = [];
    let dominoRisk = null;

    groups.forEach((group, gIdx) => {
      const gateStartMs = cursorMs;
      const gateFixedMs = group.entries.reduce((s, e) => {
        const isPar = Boolean(e.task.isParallelRunner) || (e.idx > 0 && Array.isArray(state.parallelTaskIds) && state.parallelTaskIds.includes(e.task.id));
        return s + (isPar ? 0 : e.remEstMs);
      }, 0);
      const gateOpenCount = group.entries.filter((e) => {
        const isPar = Boolean(e.task.isParallelRunner) || (e.idx > 0 && Array.isArray(state.parallelTaskIds) && state.parallelTaskIds.includes(e.task.id));
        return !isPar && e.isFlexible;
      }).length;
      const windowMs = group.targetEndMs !== null ? group.targetEndMs - gateStartMs : 0;

      let gateFlexPerTaskMs = flexPerOpenMs;
      if (group.targetEndMs !== null && gateOpenCount > 0) {
        const rawPerTaskMs = Math.max(0, windowMs - gateFixedMs) / gateOpenCount;
        gateFlexPerTaskMs = Math.floor(rawPerTaskMs / 1000) * 1000;
      }

      group.entries.forEach((e) => {
        const isParallel = Boolean(e.task.isParallelRunner) || (e.idx > 0 && Array.isArray(state.parallelTaskIds) && state.parallelTaskIds.includes(e.task.id));
        const projectedStartMs = isParallel ? (e.task.startedAtEpochMs || now) : cursorMs;
        const allocatedMs = e.isFlexible ? gateFlexPerTaskMs : e.remEstMs;
        if (!isParallel) {
          cursorMs += allocatedMs;
        }
        const projectedEndMs = projectedStartMs + allocatedMs;

        const lateByMs = e.dueMs !== null ? projectedEndMs - e.dueMs : 0;
        const mustStartByMs = e.dueMs !== null && e.estMs > 0 ? e.dueMs - e.estMs : null;
        const role =
          e.estMs > 0 && e.dueMs !== null
            ? 'both'
            : e.dueMs !== null
              ? 'clock'
              : e.estMs > 0
                ? 'time'
                : 'flex';

        if (e.idx > 0 && mustStartByMs !== null && !dominoRisk && now >= mustStartByMs - 5 * 60000) {
          dominoRisk = { task: e.task, dueMs: e.dueMs, estMs: e.estMs, mustStartByMs, lateMs: Math.max(0, now - mustStartByMs) };
        }

        items.push({
          task: e.task,
          idx: e.idx,
          isParallel,
          estMs: e.estMs,
          spentMs: e.spentMs,
          remEstMs: e.remEstMs,
          isFlexible: e.isFlexible,
          allocatedMs,
          projectedStartMs,
          projectedEndMs: allocatedMs > 0 || e.estMs > 0 || e.dueMs !== null ? projectedEndMs : null,
          dueMs: e.dueMs,
          lateByMs,
          mustStartByMs,
          role,
          closesGateIdx: group.isDeadlineGate && e.task.id === group.gateTask.id ? gIdx : null,
        });
      });

      if (group.isDeadlineGate) {
        const lateByMs = cursorMs - group.targetEndMs;
        gates.push({
          gateIdx: gIdx,
          dueMs: group.targetEndMs,
          dueBy: group.gateTask.dueBy,
          taskId: group.gateTask.id,
          taskTitle: group.gateTask.title,
          taskCount: group.entries.length,
          fixedMs: gateFixedMs,
          openCount: gateOpenCount,
          flexPerOpenMs: gateFlexPerTaskMs,
          windowMs,
          endMs: cursorMs,
          lateByMs,
          isLate: lateByMs > 60000,
          bufferMs: Math.max(0, group.targetEndMs - cursorMs),
        });
        if (group.targetEndMs > cursorMs) {
          cursorMs = group.targetEndMs;
        }
      }
    });

    return { items, gates, totalEstRemainingMs, flexPoolMs, openCount, flexPerOpenMs, remTimerMs, dominoRisk };
  }

  function offerExtendIfTasksExceedTimer() {
    if (state.status === 'idle') return false;
    const sched = computeTaskSchedule();
    const remTimerMs = Math.max(0, state.totalMs - getCurrentElapsedMs());
    const gapMin = Math.ceil((sched.totalEstRemainingMs - remTimerMs) / 60000);
    if (gapMin >= 2) {
      openCmdConfirmModal(
        'extend_timer',
        `Your remaining tasks need ${formatEstMinutes(gapMin)} more than the timer. Extend by ${formatEstMinutes(gapMin)}?`,
        `Your remaining tasks need ${formatEstMinutes(gapMin)} more than the timer. Do you want to extend the timer by ${formatEstMinutes(gapMin)}?`,
        null,
        { seconds: gapMin * 60 }
      );
      return true;
    }
    return false;
  }

  function buildSpokenPaceSummary() {
    const sched = computeTaskSchedule();
    const remTimerMs = Math.max(0, state.totalMs - getCurrentElapsedMs());
    if (sched.dominoRisk) {
      const t = sched.dominoRisk.task;
      return `Heads up, ${t.title} needs ${formatEstMinutes(t.estMinutes)} before ${formatDueByDisplay(t.dueBy)}. You should switch to it soon.`;
    }
    const activeItem = sched.items[0];
    if (activeItem && activeItem.remEstMs > remTimerMs + 60000) {
      const shortMin = Math.ceil((activeItem.remEstMs - remTimerMs) / 60000);
      return `Time is tight. ${activeItem.task.title} needs ${formatEstMinutes(Math.ceil(activeItem.remEstMs / 60000))}, and you have ${formatEstMinutes(Math.floor(remTimerMs / 60000))} left, about ${shortMin} minutes short.`;
    }
    if (sched.totalEstRemainingMs > 0) {
      const diffMin = Math.round((remTimerMs - sched.totalEstRemainingMs) / 60000);
      if (diffMin < -1) {
        return `Your remaining tasks need about ${Math.abs(diffMin)} minutes more than what is left on the timer.`;
      }
      if (diffMin >= 2) {
        return `You are on track with about ${diffMin} minutes of buffer left.`;
      }
      return 'You are right on pace for your remaining tasks.';
    }
    return `You have ${formatSpokenHoursMinutes(remTimerMs)} left on the timer.`;
  }

  const _scheduleHoverMap = new Map();

  function registerHoverCard(key, data) {
    _scheduleHoverMap.set(key, data);
    return key;
  }

  function showScheduleHoverCard(key, clientX, clientY) {
    const card = el.scheduleHoverCard;
    const data = _scheduleHoverMap.get(key);
    if (!card || !data) return;

    const rowsHtml = (data.rows || [])
      .map((r) => `<div class="shc-row"><span>${escapeHtml(r.label)}</span><strong>${escapeHtml(r.value)}</strong></div>`)
      .join('');
    const statusHtml = data.statusText
      ? `<div class="shc-status ${data.statusCls || 'info'}">${escapeHtml(data.statusText)}</div>`
      : '';

    card.innerHTML = `
      <div class="shc-top">
        <div class="shc-title">${escapeHtml(data.title)}</div>
        <span class="shc-role ${data.roleCls || ''}">${escapeHtml(data.roleLabel || '')}</span>
      </div>
      ${rowsHtml}
      ${statusHtml}
    `;
    card.classList.remove('hidden');
    positionScheduleHoverCard(clientX, clientY);
  }

  function positionScheduleHoverCard(clientX, clientY) {
    const card = el.scheduleHoverCard;
    if (!card || card.classList.contains('hidden')) return;
    const pad = 14;
    const rect = card.getBoundingClientRect();
    let left = clientX + pad;
    let top = clientY + pad;
    if (left + rect.width > window.innerWidth - 10) {
      left = Math.max(10, clientX - rect.width - pad);
    }
    if (top + rect.height > window.innerHeight - 10) {
      top = Math.max(10, clientY - rect.height - pad);
    }
    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(top)}px`;
  }

  function hideScheduleHoverCard() {
    if (el.scheduleHoverCard) el.scheduleHoverCard.classList.add('hidden');
  }

  function buildItemHoverPayload(it, idx, overlappingNames = []) {
    const fmt = (ms) => formatTimeInZone(new Date(ms), state.timezone, false);
    const mins = Math.max(1, Math.round((it.allocatedMs || 0) / 60000));
    const roleMap = {
      both: { label: 'Time + Clock', cls: 'both' },
      clock: { label: 'Clock Only', cls: 'clock' },
      time: { label: 'Fixed Time', cls: 'fixed' },
      flex: { label: 'Flexible', cls: '' },
    };
    const rm = roleMap[it.role] || roleMap.flex;
    const rows = [
      { label: 'Projected', value: `${fmt(it.projectedStartMs)} → ${fmt(it.projectedEndMs)} (${formatEstMinutes(mins)})` },
    ];
    if (it.mustStartByMs !== null) {
      rows.push({ label: 'Should start by', value: fmt(it.mustStartByMs) });
    }
    if (it.dueMs !== null) {
      rows.push({ label: 'Must end by', value: formatDueByDisplay(it.task.dueBy) });
    }

    let statusText = '✓ Fits comfortably in schedule';
    let statusCls = 'ok';
    if (it.dueMs !== null && it.lateByMs > 60000) {
      const lateMin = Math.max(1, Math.round(it.lateByMs / 60000));
      statusText = `⚠️ Ends +${formatEstMinutes(lateMin)} past ${formatDueByDisplay(it.task.dueBy)} deadline`;
      statusCls = 'late';
    } else if (overlappingNames.length > 0) {
      statusText = `⚠️ Overlaps required slot for: ${overlappingNames.join(', ')}`;
      statusCls = 'late';
    } else if (it.role === 'clock') {
      statusText = `✓ ${formatEstMinutes(mins)} available before ${formatDueByDisplay(it.task.dueBy)}`;
      statusCls = 'ok';
    } else if (it.isFlexible) {
      statusText = `Elastic task — absorbs ~${formatEstMinutes(mins)} before next checkpoint`;
      statusCls = 'info';
    }

    return {
      title: `#${idx + 1} ${it.task.title}`,
      roleLabel: rm.label,
      roleCls: rm.cls,
      rows,
      statusText,
      statusCls,
    };
  }

  function renderStep2ClockBar(sched, timerMs) {
    if (!el.taskPlanClockBar) return;
    const items = sched.items || [];
    const gates = sched.gates || [];
    if (!items.length || timerMs <= 0 || state.planViewMode !== 'bar') {
      el.taskPlanClockBar.classList.add('hidden');
      el.taskPlanClockBar.innerHTML = '';
      return;
    }

    const startMs = items[0].projectedStartMs || Date.now();
    const lastItemEnd = items.reduce((m, it) => Math.max(m, it.projectedEndMs || 0), startMs);
    const lastGateDue = gates.reduce((m, g) => Math.max(m, g.dueMs || 0), startMs);
    const endMs = Math.max(startMs + timerMs, lastItemEnd, lastGateDue);
    const spanMs = Math.max(60000, endMs - startMs);

    const pctOf = (ms) => Math.max(0, Math.min(100, ((ms - startMs) / spanMs) * 100));
    const fmtShort = (ms) => formatTimeInZone(new Date(ms), state.timezone, false);

    const pinLabels = [
      `<span class="cb-pin-label cb-start-label" style="left: 0%">${escapeHtml(fmtShort(startMs))}</span>`,
      `<span class="cb-pin-label cb-end-label" style="right: 0%">⏱ ${escapeHtml(fmtShort(endMs))}</span>`,
    ];

    // Group very close deadline flags (within 6% of bar width) so they never overlap or squeeze
    const sortedGates = [...gates].sort((a, b) => a.dueMs - b.dueMs);
    const flagClusters = [];
    sortedGates.forEach((g) => {
      const pct = pctOf(g.dueMs);
      const prev = flagClusters[flagClusters.length - 1];
      if (prev && Math.abs(pct - prev.pct) < 6) {
        prev.gates.push(g);
        prev.isLate = prev.isLate || g.isLate;
      } else {
        flagClusters.push({ pct, gates: [g], isLate: !!g.isLate });
      }
    });

    // Stagger into 2 rows if adjacent clusters are still within 14% horizontally
    let hasTwoFlagRows = false;
    let lastRow0Left = -100;
    flagClusters.forEach((cluster, cIdx) => {
      const clampedLeft = Math.max(11, Math.min(84, cluster.pct));
      let row = 0;
      if (clampedLeft - lastRow0Left < 14) {
        row = 1;
        hasTwoFlagRows = true;
      } else {
        lastRow0Left = clampedLeft;
      }

      const first = cluster.gates[0];
      const count = cluster.gates.length;
      const hoverPayload =
        count === 1
          ? {
            title: `🚩 ${first.taskTitle}`,
            roleLabel: 'Deadline',
            roleCls: 'clock',
            rows: [{ label: 'Finish by', value: formatDueByDisplay(first.dueBy) || fmtShort(first.dueMs) }],
            statusText: first.isLate
              ? `⚠️ Projected +${formatEstMinutes(Math.max(1, Math.round((first.lateByMs || 0) / 60000)))} late`
              : '✓ Fits before deadline',
            statusCls: first.isLate ? 'late' : 'ok',
          }
          : {
            title: `🚩 ${count} Deadlines`,
            roleLabel: 'Deadlines',
            roleCls: 'clock',
            rows: cluster.gates.map((g) => ({
              label: formatDueByDisplay(g.dueBy) || fmtShort(g.dueMs),
              value: g.taskTitle,
            })),
            statusText: cluster.isLate ? '⚠️ One or more deadlines are late' : '✓ All fit before deadlines',
            statusCls: cluster.isLate ? 'late' : 'ok',
          };
      const hoverKey = registerHoverCard(`pin_${cIdx}`, hoverPayload);
      const labelText =
        count === 1
          ? `🚩 ${escapeHtml(fmtShort(first.dueMs))}`
          : `🚩 ${escapeHtml(fmtShort(first.dueMs))} (+${count - 1})`;
      pinLabels.push(
        `<span class="cb-pin-label cb-flag-pin ${cluster.isLate ? 'late' : 'ok'}${row === 1 ? ' is-row-2' : ''}" data-hover-key="${hoverKey}" style="left: ${clampedLeft.toFixed(2)}%">${labelText}</span>`
      );
    });

    const blocksHtml = [];
    items.forEach((it, idx) => {
      // Clock-only deadline task (Finish by set, no Side time): shown as a 🚩 pin marker only, not a full-width block
      if (it.dueMs !== null && !it.task.estMinutes) {
        return;
      }
      const sMs = it.projectedStartMs || startMs;
      const eMs = it.projectedEndMs || sMs;
      const isStarved = !it.allocatedMs || it.allocatedMs < 30000;
      const hoverKey = registerHoverCard(`bar_${idx}`, buildItemHoverPayload(it, idx));

      if (isStarved) {
        const dotLeft = Math.max(1, Math.min(99, pctOf(sMs)));
        blocksHtml.push(
          `<div class="cb-starved-dot" data-hover-key="${hoverKey}" style="left:${dotLeft.toFixed(2)}%"></div>`
        );
        return;
      }

      const mins = Math.max(1, Math.round(it.allocatedMs / 60000));
      const roleCls =
        it.role === 'both'
          ? 'cb-both'
          : it.role === 'clock'
            ? 'cb-clock'
            : it.role === 'time'
              ? 'cb-fixed'
              : 'cb-flex';

      const segText = (w, m) => {
        const dur = formatEstMinutes(m);
        if (w >= 24) return `<span>#${idx + 1} ${escapeHtml(it.task.title.slice(0, 12))} · ${dur}</span>`;
        if (w >= 11) return `<span>#${idx + 1} · ${dur}</span>`;
        if (w >= 7) return `<span>${dur}</span>`;
        return '';
      };

      const isSpilling = it.dueMs !== null && it.lateByMs > 60000;
      if (isSpilling) {
        const splitMs = Math.max(sMs, Math.min(eMs, it.dueMs));
        if (splitMs > sMs) {
          const l1 = pctOf(sMs);
          const w1 = Math.max(0.8, pctOf(splitMs) - l1);
          const onTimeMin = Math.max(1, Math.round((splitMs - sMs) / 60000));
          blocksHtml.push(
            `<div class="cb-seg ${roleCls}" data-hover-key="${hoverKey}" style="left:${l1.toFixed(2)}%;width:${w1.toFixed(2)}%">${segText(w1, onTimeMin)}</div>`
          );
        }
        const l2 = pctOf(splitMs);
        const w2 = Math.max(1.4, pctOf(eMs) - l2);
        const lateMin = Math.max(1, Math.round(it.lateByMs / 60000));
        blocksHtml.push(
          `<div class="cb-seg cb-spill" data-hover-key="${hoverKey}" style="left:${l2.toFixed(2)}%;width:${w2.toFixed(2)}%">${w2 >= 7 ? `<span>+${lateMin}m</span>` : ''}</div>`
        );
      } else {
        const l = pctOf(sMs);
        const w = Math.max(0.8, pctOf(eMs) - l);
        const isTight = it.dueMs !== null && it.dueMs - eMs >= 0 && it.dueMs - eMs <= 4 * 60000;
        blocksHtml.push(
          `<div class="cb-seg ${roleCls}${isTight ? ' cb-tight' : ''}" data-hover-key="${hoverKey}" style="left:${l.toFixed(2)}%;width:${w.toFixed(2)}%">${segText(w, mins)}</div>`
        );
      }
    });

    const pinLines = gates.map((g) => {
      const left = pctOf(g.dueMs);
      const isGateTight = !g.isLate && (
        (g.openCount === 0 && g.fixedMs > 0 && g.bufferMs >= 0 && g.bufferMs <= 4 * 60000) ||
        (g.openCount > 0 && g.flexPerOpenMs < 5 * 60000)
      );
      const pinCls = g.isLate ? 'late' : (isGateTight ? 'tight' : 'ok');
      return `<div class="cb-pin-line ${pinCls}" style="left: ${left.toFixed(2)}%"></div>`;
    });

    const hasLegend = gates.length > 0 || items.some((it) => it.isFlexible);
    const legendHtml = hasLegend
      ? `<div class="cb-legend">
           <span class="cb-leg-item"><i class="cb-dot fixed"></i>Fixed</span>
           <span class="cb-leg-item"><i class="cb-dot clock"></i>Deadline</span>
           <span class="cb-leg-item"><i class="cb-dot flex"></i>Flexible</span>
           <span class="cb-leg-item"><i class="cb-dot late"></i>Clash / 0m</span>
         </div>`
      : '';

    el.taskPlanClockBar.innerHTML = `
      <div class="clock-bar-pins${hasTwoFlagRows ? ' has-two-rows' : ''}">${pinLabels.join('')}</div>
      <div class="clock-bar-track">${blocksHtml.join('')}${pinLines.join('')}</div>
      ${legendHtml}
    `;
    el.taskPlanClockBar.classList.remove('hidden');
  }

  function renderStep2Calendar(sched, timerMs) {
    if (!el.taskPlanCalendar) return;
    const items = sched.items || [];
    const gates = sched.gates || [];
    const showTimeline = Boolean(items.length && timerMs > 0 && state.planViewMode === 'calendar');

    if (el.step2View) {
      el.step2View.classList.toggle('step2-split-active', showTimeline);
    }

    if (!showTimeline) {
      el.taskPlanCalendar.classList.add('hidden');
      el.taskPlanCalendar.innerHTML = '';
      return;
    }

    const nowMs = items[0].projectedStartMs || Date.now();
    const timerEndMs = nowMs + timerMs;
    const lastItemEnd = items.reduce((m, it) => Math.max(m, it.projectedEndMs || 0), nowMs);
    const lastGateDue = gates.reduce((m, g) => Math.max(m, g.dueMs || 0), nowMs);

    const gridStartMs = Math.floor(nowMs / (5 * 60000)) * (5 * 60000);
    const rawEndMs = Math.max(timerEndMs, lastItemEnd, lastGateDue) + 6 * 60000;
    const gridEndMs = Math.ceil(rawEndMs / (10 * 60000)) * (10 * 60000);
    const totalMins = Math.max(30, (gridEndMs - gridStartMs) / 60000);
    const pxPerMin = 2.1;
    const baseHeightPx = Math.round(totalMins * pxPerMin);
    const yOf = (ms) => Math.max(0, ((ms - gridStartMs) / 60000) * pxPerMin);
    const fmt = (ms) => formatTimeInZone(new Date(ms), state.timezone, false);
    const fmtShort = (ms) => fmt(ms).replace(/\s*(AM|PM)$/i, '');

    const starved = items.filter((it) => it.isFlexible && it.allocatedMs < 60000);
    const starvedHtml =
      starved.length > 0
        ? `<div class="vtrack-starved">⚠️ ${starved.length} flex ${starved.length === 1 ? 'task has' : 'tasks have'} <strong>0m left</strong>: ${escapeHtml(starved.map((s) => s.task.title).join(', '))}</div>`
        : '';

    // Multi-column lanes: 1 dedicated vertical column per task!
    const laneStep = items.length > 8 ? 13 : 16;
    const tracksLeftPx = 56;
    const tracksWidthPx = Math.max(26, items.length * laneStep + 10);
    const labelsLeftPx = tracksLeftPx + tracksWidthPx + 8;

    const laneHeadersHtml = items
      .map((_, idx) => `<span class="vt-lane-hdr" data-lane-idx="${idx}" style="left:${tracksLeftPx + idx * laneStep - 2}px">${idx + 1}</span>`)
      .join('');

    const laneGuidesHtml = items
      .map((_, idx) => `<span class="vt-lane-guide" style="left:${idx * laneStep + 2}px"></span>`)
      .join('');

    // Required deadline slots for any anchored task running late (drawn in that task's OWN column!)
    const requiredSlots = items
      .map((it, idx) => ({ item: it, colIdx: idx }))
      .filter(({ item }) => item.mustStartByMs !== null && item.lateByMs > 60000)
      .map(({ item, colIdx }) => ({
        item,
        colIdx,
        startMs: Math.max(gridStartMs, item.mustStartByMs),
        endMs: item.dueMs,
      }));

    // 15-min hairline clock ticks
    const ticksHtml = [];
    const firstTickMs = Math.ceil(gridStartMs / (15 * 60000)) * (15 * 60000);
    for (let t = firstTickMs; t <= gridEndMs; t += 15 * 60000) {
      const top = yOf(t);
      ticksHtml.push(
        `<div class="vt-tick" style="top:${top.toFixed(1)}px"><span class="vt-tick-time">${escapeHtml(fmtShort(t))}</span><span class="vt-tick-line"></span></div>`
      );
    }

    // Per-task vertical columns + connectors + clash bridges + clean 2-line right-side labels
    const linesHtml = [laneGuidesHtml];
    const labelsHtml = [];
    let lastLabelBottom = -10;

    items.forEach((it, idx) => {
      // Clock-only deadline task (Finish by set, no Side time): shown as a dotted horizontal 🚩 deadline line only, no vertical bar
      if (it.dueMs !== null && !it.task.estMinutes) {
        return;
      }
      const sMs = it.projectedStartMs || nowMs;
      const eMs = it.projectedEndMs || sMs;
      const isStarved = !it.allocatedMs || it.allocatedMs < 30000;
      const top = yOf(sMs);
      const height = isStarved ? 8 : Math.max(8, yOf(eMs) - top - 2);
      const mins = isStarved ? 0 : Math.max(1, Math.round(it.allocatedMs / 60000));
      const isLate = isStarved || (it.dueMs !== null && it.lateByMs > 60000);
      const colLeft = idx * laneStep;

      const overlappingReqs = requiredSlots.filter(
        (rs) => rs.item.task.id !== it.task.id && sMs < rs.endMs && eMs > rs.startMs
      );
      const roleCls = isLate
        ? 'vt-late'
        : it.role === 'both'
          ? 'vt-both'
          : it.role === 'clock'
            ? 'vt-clock'
            : it.role === 'time'
              ? 'vt-fixed'
              : 'vt-flex';

      const hoverKey = registerHoverCard(
        `cal_${idx}`,
        buildItemHoverPayload(
          it,
          idx,
          overlappingReqs.map((r) => `#${r.colIdx + 1} ${r.item.task.title} (${fmtShort(r.startMs)}–${fmtShort(r.endMs)})`)
        )
      );

      // Dedicated vertical bar in Task #(idx+1)'s own column
      linesHtml.push(
        `<div class="vt-bar ${roleCls}" data-lane-idx="${idx}" data-hover-key="${hoverKey}" style="left:${colLeft}px;top:${top.toFixed(1)}px;height:${height.toFixed(1)}px"></div>`
      );

      // Draw exact clash bridge spanning between THIS task's column and the clashing task's column!
      let clashSubtext = '';
      if (overlappingReqs.length > 0) {
        const rs = overlappingReqs[0];
        const ovStart = Math.max(sMs, rs.startMs);
        const ovEnd = Math.min(eMs, rs.endMs);
        const ovMin = Math.max(1, Math.round((ovEnd - ovStart) / 60000));
        const ovTop = yOf(ovStart);
        const ovH = Math.max(8, yOf(ovEnd) - ovTop);
        const targetLeft = rs.colIdx * laneStep;
        const bridgeLeft = Math.min(colLeft, targetLeft);
        const bridgeWidth = Math.max(10, Math.abs(targetLeft - colLeft) + 8);
        const clashRangeStr = `${fmtShort(ovStart)}–${fmtShort(ovEnd)}`;

        linesHtml.push(
          `<div class="vt-clash-bridge" data-hover-key="${hoverKey}" style="left:${bridgeLeft}px;width:${bridgeWidth}px;top:${ovTop.toFixed(1)}px;height:${ovH.toFixed(1)}px"></div>`
        );
        clashSubtext = `<div class="vt-label-clash">⚠️ Clash #${rs.colIdx + 1} (${escapeHtml(clashRangeStr)} · ${formatEstMinutes(ovMin)})</div>`;
      } else if (!isStarved && isLate) {
        const lateMin = Math.max(1, Math.round(it.lateByMs / 60000));
        clashSubtext = `<div class="vt-label-clash">↳ +${formatEstMinutes(lateMin)} past ${escapeHtml(formatDueByDisplay(it.task.dueBy))}</div>`;
      }

      // Clean 2-line label (compact inline badge for 0m starved tasks so labels stay aligned and never overlap!)
      const idealTop = top;
      const labelTop = Math.max(idealTop, lastLabelBottom + 6);
      const estLabelHeight = clashSubtext ? 54 : 36;
      lastLabelBottom = labelTop + estLabelHeight;

      // Dotted connector aligned to the label's actual vertical position
      const connWidth = Math.max(4, tracksWidthPx - colLeft - 6);
      linesHtml.push(
        `<div class="vt-connector" data-lane-idx="${idx}" style="left:${colLeft + 8}px;width:${connWidth}px;top:${(labelTop + 8).toFixed(1)}px"></div>`
      );

      const durBadgeHtml = isStarved
        ? `<span class="vt-label-dur starved">⚠️ 0m · squeezed</span>`
        : `<span class="vt-label-dur">${escapeHtml(formatEstMinutes(mins))}</span>`;
      labelsHtml.push(`
        <div class="vt-label ${isLate ? 'is-late' : ''}" data-lane-idx="${idx}" data-hover-key="${hoverKey}" style="top:${labelTop.toFixed(1)}px">
          <div class="vt-label-main">
            <span class="vt-dot ${roleCls}"></span>
            <span class="vt-label-title">#${idx + 1} ${escapeHtml(it.task.title)}</span>
          </div>
          <div class="vt-label-meta">
            <span class="vt-label-time">${escapeHtml(fmtShort(sMs))}–${escapeHtml(fmtShort(eMs))}</span>
            ${durBadgeHtml}
          </div>
          ${clashSubtext}
        </div>
      `);
    });

    // Required Deadline Slot drawn in each late task's OWN column
    requiredSlots.forEach((rs, rIdx) => {
      const it = rs.item;
      const top = yOf(rs.startMs);
      const height = Math.max(10, yOf(rs.endMs) - top);
      const lateMin = Math.max(1, Math.round(it.lateByMs / 60000));
      const colLeft = rs.colIdx * laneStep;
      const hoverKey = registerHoverCard(`req_${rIdx}`, {
        title: `Required Slot: #${rs.colIdx + 1} ${it.task.title}`,
        roleLabel: 'Should Run Here',
        roleCls: 'required',
        rows: [
          { label: 'Should run', value: `${fmt(rs.startMs)} → ${fmt(rs.endMs)}` },
          { label: 'Currently starts', value: fmt(it.projectedStartMs) },
        ],
        statusText: `⚠️ Delayed by +${formatEstMinutes(lateMin)} because earlier tasks clash with this slot`,
        statusCls: 'late',
      });
      linesHtml.push(
        `<div class="vt-req-bar" data-hover-key="${hoverKey}" style="left:${colLeft}px;top:${top.toFixed(1)}px;height:${height.toFixed(1)}px"></div>`
      );
    });

    // Hairline dotted horizontal deadline pins + Timer end
    const markersHtml = gates.map((g, gIdx) => {
      const top = yOf(g.dueMs);
      const hoverKey = registerHoverCard(`vt_gate_${gIdx}`, {
        title: `🚩 ${g.taskTitle}`,
        roleLabel: 'Deadline',
        roleCls: 'clock',
        rows: [{ label: 'Finish by', value: formatDueByDisplay(g.dueBy) || fmtShort(g.dueMs) }],
        statusText: g.isLate
          ? `⚠️ Projected +${formatEstMinutes(Math.max(1, Math.round((g.lateByMs || 0) / 60000)))} late`
          : '✓ Fits before deadline',
        statusCls: g.isLate ? 'late' : 'ok',
      });
      return `<div class="vt-deadline ${g.isLate ? 'late' : 'ok'}" data-hover-key="${hoverKey}" style="top:${top.toFixed(1)}px"><span class="vt-deadline-chip">🚩 ${escapeHtml(fmtShort(g.dueMs))} · ${escapeHtml(g.taskTitle)}</span></div>`;
    });
    markersHtml.push(
      `<div class="vt-timer-end" style="top:${yOf(timerEndMs).toFixed(1)}px"><span class="vt-timer-chip">⏱ ${escapeHtml(fmtShort(timerEndMs))}</span></div>`
    );

    const finalHeightPx = Math.max(baseHeightPx, Math.ceil(lastLabelBottom + 18));

    // Preserve scroll position across live 1-second re-renders
    const prevScrollEl = el.taskPlanCalendar.querySelector('.vtrack-scroll');
    const savedScrollTop = prevScrollEl ? prevScrollEl.scrollTop : 0;

    el.taskPlanCalendar.innerHTML = `
      <div class="vtrack-header">
        <div>
          <h3 class="vtrack-title">Live Schedule</h3>
        </div>
        <div class="vtrack-legend">
          <span><i class="vtl-dot fixed"></i>Fixed</span>
          <span><i class="vtl-dot clock"></i>Deadline</span>
          <span><i class="vtl-dot flex"></i>Flex</span>
          ${requiredSlots.length > 0 ? '<span><i class="vtl-line req"></i>Clash</span>' : ''}
        </div>
      </div>
      ${starvedHtml}
      <div class="vtrack-scroll">
        <div class="vtrack-canvas" style="height:${finalHeightPx}px">
          ${ticksHtml.join('')}
          <div class="vt-tracks-col" style="left:${tracksLeftPx}px;width:${tracksWidthPx}px">${linesHtml.join('')}</div>
          <div class="vt-labels-col" style="left:${labelsLeftPx}px">${labelsHtml.join('')}</div>
          <div class="vt-markers-col">${markersHtml.join('')}</div>
        </div>
      </div>
    `;

    const nextScrollEl = el.taskPlanCalendar.querySelector('.vtrack-scroll');
    if (nextScrollEl && savedScrollTop > 0) {
      nextScrollEl.scrollTop = savedScrollTop;
    }

    // Synchronized hover spotlight across bar, connector, and label (dims non-hovered bars)
    const canvasEl = el.taskPlanCalendar.querySelector('.vtrack-canvas');
    const setLaneHover = (idxStr) => {
      if (canvasEl) canvasEl.classList.toggle('vt-has-hover', idxStr !== null);
      el.taskPlanCalendar.querySelectorAll('[data-lane-idx]').forEach((node) => {
        node.classList.toggle('vt-hover-active', idxStr !== null && node.dataset.laneIdx === idxStr);
      });
    };
    el.taskPlanCalendar.querySelectorAll('[data-lane-idx]').forEach((node) => {
      node.addEventListener('mouseenter', () => setLaneHover(node.dataset.laneIdx));
      node.addEventListener('mouseleave', () => setLaneHover(null));
    });
    el.taskPlanCalendar.classList.remove('hidden');
  }

  function updatePlanViewToggleUI() {
    const isCal = state.planViewMode === 'calendar';
    if (el.planViewBarBtn) {
      el.planViewBarBtn.classList.toggle('active', !isCal);
      el.planViewBarBtn.setAttribute('aria-pressed', String(!isCal));
    }
    if (el.planViewCalBtn) {
      el.planViewCalBtn.classList.toggle('active', isCal);
      el.planViewCalBtn.setAttribute('aria-pressed', String(isCal));
    }
  }

  function highlightTaskRowsByIds(ids) {
    if (!el.taskList) return;
    const idSet = new Set((ids || []).filter(Boolean));
    el.taskList.querySelectorAll('.task-item').forEach((row) => {
      row.classList.toggle('clash-highlight', idSet.has(row.dataset.id));
    });
  }

  function renderStep2Conflicts(sched, timerMs) {
    if (!el.taskConflictStrip) return;
    const items = sched.items || [];
    const gates = sched.gates || [];
    const cards = [];

    // 1. Detect deadline clashes & identify which earlier task is pushing each late task
    items.forEach((it, idx) => {
      if (it.dueMs === null || it.lateByMs <= 60000) return;
      const lateMin = Math.max(1, Math.round(it.lateByMs / 60000));
      const dueStr = formatDueByDisplay(it.task.dueBy);
      const earlierFixed = items
        .slice(0, idx)
        .filter((prev) => prev.estMs > 0)
        .sort((a, b) => b.estMs - a.estMs);
      const blocker = earlierFixed[0] || (idx > 0 ? items[0] : null);
      const highlightIds = blocker ? [it.task.id, blocker.task.id] : [it.task.id];

      const reason = blocker
        ? `pushed by <strong>#${items.indexOf(blocker) + 1} ${escapeHtml(blocker.task.title)}</strong>`
        : `needs ${formatEstMinutes(Math.ceil(it.remEstMs / 60000))} before ${escapeHtml(dueStr)}`;

      const actions = [];
      if (idx > 0) {
        actions.push(
          `<button type="button" class="conflict-fix-btn" data-fix="move_first" data-task-id="${escapeHtml(it.task.id)}">↕ Move First</button>`
        );
      }
      if (blocker && blocker.task.estMinutes && blocker.task.estMinutes > lateMin + 1) {
        actions.push(
          `<button type="button" class="conflict-fix-btn" data-fix="trim" data-task-id="${escapeHtml(blocker.task.id)}" data-trim="${lateMin}">✂ Trim #${items.indexOf(blocker) + 1} (-${lateMin}m)</button>`
        );
      }

      cards.push(`
        <div class="conflict-card danger" data-highlight-ids="${escapeHtml(highlightIds.join(','))}">
          <div class="conflict-main">
            <span class="conflict-badge danger">CLASH +${escapeHtml(formatEstMinutes(lateMin))}</span>
            <span class="conflict-text"><strong>#${idx + 1} ${escapeHtml(it.task.title)}</strong> misses 🚩 ${escapeHtml(dueStr)} — ${reason}</span>
          </div>
          ${actions.length ? `<div class="conflict-actions">${actions.join('')}</div>` : ''}
        </div>
      `);
    });

    // 2. If no red clashes, flag tight deadline gates ONLY when fixed time leaves <=4m buffer OR flex tasks get <5m each
    if (cards.length === 0) {
      const tightGates = gates.filter((g) => {
        if (g.isLate) return false;
        if (g.openCount > 0) return g.flexPerOpenMs < 5 * 60000;
        return g.fixedMs > 0 && g.bufferMs >= 0 && g.bufferMs <= 4 * 60000;
      });
      tightGates.slice(0, 2).forEach((g) => {
        const dueStr = formatDueByDisplay(g.dueBy);
        const msg = g.openCount > 0
          ? `only ~${formatEstMinutes(Math.max(0, Math.round(g.flexPerOpenMs / 60000)))} left per flexible task`
          : (Math.round(g.bufferMs / 60000) === 0 ? 'zero buffer' : `only ${formatEstMinutes(Math.round(g.bufferMs / 60000))} margin`);
        cards.push(`
          <div class="conflict-card warn" data-highlight-ids="${escapeHtml(g.taskId || '')}">
            <div class="conflict-main">
              <span class="conflict-badge warn">TIGHT FIT</span>
              <span class="conflict-text"><strong>${escapeHtml(g.taskTitle)}</strong> (🚩 ${escapeHtml(dueStr)}) has ${escapeHtml(msg)}</span>
            </div>
          </div>
        `);
      });
    }

    if (cards.length === 0) {
      el.taskConflictStrip.classList.add('hidden');
      el.taskConflictStrip.innerHTML = '';
      highlightTaskRowsByIds([]);
      return;
    }

    el.taskConflictStrip.innerHTML = cards.join('');
    el.taskConflictStrip.classList.remove('hidden');

    // Bind 1-click fixes & cross-row hover highlight
    el.taskConflictStrip.querySelectorAll('.conflict-card').forEach((card) => {
      const ids = (card.dataset.highlightIds || '').split(',').filter(Boolean);
      card.addEventListener('mouseenter', () => highlightTaskRowsByIds(ids));
      card.addEventListener('mouseleave', () => highlightTaskRowsByIds([]));
    });
    el.taskConflictStrip.querySelectorAll('.conflict-fix-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const fix = btn.dataset.fix;
        const tid = btn.dataset.taskId;
        const idx = state.tasks.findIndex((t) => t.id === tid);
        if (idx < 0) return;
        if (fix === 'move_first') {
          const firstOpenIdx = state.tasks.findIndex((t) => !t.completed);
          if (firstOpenIdx >= 0 && idx !== firstOpenIdx) {
            moveTask(idx, firstOpenIdx);
            showToast(`Moved "${state.tasks[firstOpenIdx].title}" to first to clear the clash.`, '↕');
          }
        } else if (fix === 'trim') {
          const trimMin = Math.max(1, parseInt(btn.dataset.trim, 10) || 1);
          const task = state.tasks[idx];
          if (task && task.estMinutes) {
            task.estMinutes = Math.max(1, task.estMinutes - trimMin);
            saveTasks();
            renderTasks();
            renderLiveTaskList();
            showToast(`Trimmed "${task.title}" to ${formatEstMinutes(task.estMinutes)}.`, '✂');
          }
        }
      });
    });
  }

  let _isHorizontalCalendarDragging = false;

  function wireHorizontalCalendarCollapseToggle(containerEl) {
    if (!containerEl || containerEl.dataset.hcalCollapseBound === '1') return;
    containerEl.dataset.hcalCollapseBound = '1';

    const toggleCollapse = (btn) => {
      const wrapEl = containerEl.querySelector('.hcal-wrap');
      if (!wrapEl) return;
      const willCollapse = !wrapEl.classList.contains('is-collapsed');
      localStorage.setItem('focusKeep_calendarCollapsed', willCollapse ? '1' : '0');
      wrapEl.classList.toggle('is-collapsed', willCollapse);
      btn.setAttribute('aria-expanded', willCollapse ? 'false' : 'true');
    };

    // Trigger on pointerdown so live 1s timer re-renders can never swallow clicks between mousedown and mouseup
    containerEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const btn = e.target.closest('[data-hcal-toggle-collapse]');
      if (!btn) return;
      e.preventDefault();
      toggleCollapse(btn);
    });

    containerEl.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const btn = e.target.closest('[data-hcal-toggle-collapse]');
      if (!btn) return;
      e.preventDefault();
      toggleCollapse(btn);
    });
  }

  function wireHorizontalCalendarDragReorder(containerEl) {
    if (!containerEl) return;
    const layer = containerEl.querySelector('.hcal-events-layer');
    if (!layer) return;
    let draggedId = null;
    let draggedRow = null;
    const rowStepPx = 36;

    const reflowRowTops = () => {
      const allRows = Array.from(layer.querySelectorAll('.hcal-row'));
      allRows.forEach((r, idx) => {
        r.style.top = `${idx * rowStepPx + 2}px`;
      });
    };

    const commitOrder = () => {
      const orderedIds = Array.from(layer.querySelectorAll('.hcal-row[data-hcal-task-id]'))
        .map((r) => r.dataset.hcalTaskId)
        .filter(Boolean);
      if (orderedIds.length < 2) return;
      // Preserve any tasks not shown in the calendar (e.g. completed or clock-only) in their relative slots,
      // and reorder the draggable tasks to match the new calendar order
      const draggableSet = new Set(orderedIds);
      const byId = new Map(state.tasks.map((t) => [t.id, t]));
      let ptr = 0;
      const nextTasks = state.tasks.map((t) => {
        if (draggableSet.has(t.id)) {
          return byId.get(orderedIds[ptr++]);
        }
        return t;
      });
      state.tasks = nextTasks;
      _lastFocusTimelineKey = '';
      saveTasks();
      saveActiveSessionSnapshot();
      renderTasks();
      renderLiveTaskList();
      renderParallelStrip();
      updateFocusTaskCard();
    };

    const moveSlotToPointer = (clientY) => {
      if (!draggedRow) return;
      const allRows = Array.from(layer.querySelectorAll('.hcal-row'));
      const draggableIndices = [];
      allRows.forEach((r, idx) => {
        if (r.hasAttribute('data-hcal-task-id')) draggableIndices.push(idx);
      });
      if (draggableIndices.length < 2) return;
      const firstIdx = draggableIndices[0];
      const lastIdx = draggableIndices[draggableIndices.length - 1];
      const layerRect = layer.getBoundingClientRect();
      const relY = clientY - layerRect.top - 2;
      const rawIdx = Math.floor(relY / rowStepPx);
      const targetIdx = Math.max(firstIdx, Math.min(lastIdx, rawIdx));
      const currentIdx = allRows.indexOf(draggedRow);
      if (currentIdx === -1 || targetIdx === currentIdx) return;
      if (targetIdx > currentIdx) {
        layer.insertBefore(draggedRow, allRows[targetIdx].nextSibling);
      } else {
        layer.insertBefore(draggedRow, allRows[targetIdx]);
      }
      reflowRowTops();
    };

    layer.addEventListener('dragover', (e) => {
      if (!draggedRow) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      moveSlotToPointer(e.clientY);
    });

    layer.addEventListener('drop', (e) => {
      if (!draggedRow) return;
      e.preventDefault();
      _isHorizontalCalendarDragging = false;
      draggedRow.classList.remove('hcal-dragging-slot');
      draggedId = null;
      draggedRow = null;
      commitOrder();
    });

    layer.querySelectorAll('.hcal-row[data-hcal-task-id]').forEach((row) => {
      row.addEventListener('dragstart', (e) => {
        _isHorizontalCalendarDragging = true;
        draggedId = row.dataset.hcalTaskId;
        draggedRow = row;
        hideScheduleHoverCard();
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          try {
            e.dataTransfer.setData('text/plain', draggedId);
          } catch (_) { }
        }
        requestAnimationFrame(() => {
          row.classList.add('hcal-dragging-slot');
        });
      });

      row.addEventListener('dragend', () => {
        _isHorizontalCalendarDragging = false;
        if (!draggedRow) return;
        draggedRow.classList.remove('hcal-dragging-slot');
        draggedId = null;
        draggedRow = null;
        commitOrder();
      });
    });
  }

  function buildHorizontalCalendarPins(deadlinePins, hoverPrefix) {
    if (!deadlinePins || !deadlinePins.length) {
      return { topBandHtml: '', bottomBandHtml: '', linesHtml: '', occupiedSpans: [] };
    }
    const sorted = [...deadlinePins].sort((a, b) => a.pct - b.pct);

    const markersArr = [];
    const linesHtml = sorted
      .map((p, pIdx) => {
        const overMin = p.overByMs ? Math.max(1, Math.round(p.overByMs / 60000)) : 0;
        const fullTitle = p.isTimerEnd ? 'Timer End' : p.taskTitle || p.label;
        const fullTime =
          p.timeFull ||
          (p.gate && p.gate.dueBy ? formatDueByDisplay(p.gate.dueBy) : null) ||
          (p.dueMs ? formatTimeInZone(new Date(p.dueMs), state.timezone, false) : p.timeShort);
        const pKey = registerHoverCard(`${hoverPrefix}_pin_${pIdx}`, {
          title: fullTitle,
          roleLabel: p.isTimerEnd ? (overMin > 0 ? 'Exceeded' : '') : p.cls === 'late' ? 'Behind' : p.cls === 'tight' ? 'Tight' : 'On Track',
          roleCls: p.cls === 'late' ? 'required' : 'clock',
          rows: [{ label: p.isTimerEnd ? 'Timer ends' : 'Finish by', value: fullTime }],
          statusText: p.isTimerEnd
            ? overMin > 0
              ? `Tasks exceed timer limit by +${formatEstMinutes(overMin)}`
              : ''
            : p.cls === 'late'
              ? 'Projected past deadline'
              : p.cls === 'tight'
                ? 'Tight margin (<=4m)'
                : 'On track for deadline',
          statusCls: p.cls === 'late' ? 'late' : 'ok',
        });

        const dueMs = p.gate && p.gate.dueMs ? p.gate.dueMs : 0;
        const leftPart =
          !p.isTimerEnd && dueMs > 0
            ? dueMs > Date.now()
              ? ` (in ${formatEstMinutes(Math.max(1, Math.ceil((dueMs - Date.now()) / 60000)))})`
              : ' (passed)'
            : '';
        const tipText = p.isTimerEnd ? `Timer End · ${fullTime}` : `${fullTime} · ${fullTitle}${leftPart}`;

        const dueBase = p.isTimerEnd ? `Timer End · ${fullTime}` : `${fullTime} · ${fullTitle}`;
        const dueAttrs = !p.isTimerEnd && dueMs > 0 ? `data-due-ms="${dueMs}" data-due-base="${escapeHtml(dueBase)}"` : '';

        markersArr.push(`<span class="hcal-axis-pin ${p.cls}" data-hover-key="${pKey}" data-ui-tip="${escapeHtml(tipText)}" ${dueAttrs} style="left:${p.pct.toFixed(2)}%"><span class="hcal-pin-marker"></span></span>`);
        return `<span class="hcal-pin-line ${p.cls}" data-hover-key="${pKey}" data-ui-tip="${escapeHtml(tipText)}" ${dueAttrs} style="left:${p.pct.toFixed(2)}%;top:0"></span>`;
      })
      .join('');

    return { topBandHtml: '', bottomBandHtml: '', linesHtml, markersHtml: markersArr.join(''), occupiedSpans: [] };
  }

  var _lastS2CalKey = '';
  function renderStep2HorizontalCalendar(sched, timerMs, forceRerender = false) {
    if (!el.taskPlanClockBar || _isHorizontalCalendarDragging || _hcalPointerDown || (!forceRerender && Date.now() < _hcalUserScrollingUntil)) return;
    const items = sched.items || [];
    const gates = sched.gates || [];
    if (!items.length || timerMs <= 0) {
      _lastS2CalKey = '';
      el.taskPlanClockBar.classList.add('hidden');
      el.taskPlanClockBar.innerHTML = '';
      return;
    }
    const s2Px = getActiveTimelinePxPerHour(Math.max(timerMs, 60000));
    const s2Key = `${Math.floor(timerMs / 60000)}|${s2Px}|${state.step2TimelineCollapsed ? 1 : 0}|${items.map((it) => `${it.task.id}:${it.task.title}:${it.task.estMinutes || 0}:${it.task.dueBy || ''}:${it.task.dueDate || ''}`).join(',')}`;
    if (!forceRerender && s2Key === _lastS2CalKey && el.taskPlanClockBar.querySelector('.hcal-scroll-viewport')) {
      return;
    }
    _lastS2CalKey = s2Key;

    const nowMs = Date.now();
    const sessionStartMs = nowMs;
    const timerEndMs = sessionStartMs + timerMs;
    const allSegments = [];
    let cursorMs = sessionStartMs;

    items.forEach((it, idx) => {
      if (it.dueMs !== null && !it.task.estMinutes) {
        if (it.dueMs > cursorMs) {
          cursorMs = it.dueMs;
        }
        return;
      }
      const rawAllocMs = Math.max(0, it.allocatedMs || 0);
      const dur = rawAllocMs > 0 ? Math.max(60000, rawAllocMs) : 0;
      const startMs = cursorMs;
      const endMs = startMs + Math.max(60000, dur);
      cursorMs = startMs + dur;
      allSegments.push({
        id: it.task.id,
        title: it.task.title,
        ms: dur,
        startMs,
        endMs,
        status: idx === 0 ? 'active' : 'upcoming',
        dueBy: it.task.dueBy,
        dueMs: it.dueMs,
        lateByMs: it.lateByMs || 0,
        isFlex: it.isFlexible,
        isLate: it.dueMs !== null && it.lateByMs > 60000,
        orGroup: it.task.orGroup || null,
        orSide: it.task.orSide || null,
        orPartnerTitles: getOrPartners(it.task).map((p) => p.title),
      });
    });

    const maxSegEndMs = allSegments.reduce((mx, seg) => Math.max(mx, seg.endMs || sessionStartMs), sessionStartMs);
    const maxGateDueMs = gates.reduce((mx, g) => Math.max(mx, g.dueMs || sessionStartMs), sessionStartMs);
    const maxEventEndMs = Math.max(maxSegEndMs, maxGateDueMs);
    const fullSumMs = Math.max(timerMs, maxEventEndMs - sessionStartMs, 1);
    const timerOverByMs = Math.max(0, maxSegEndMs - timerEndMs);
    const fmtShort = (ms) => formatTimeInZone(new Date(ms), state.timezone, false);

    const isZoom1h = state.focusCalZoom === '1h' && fullSumMs > 65 * 60000;
    const winStartMs = sessionStartMs;
    const winEndMs = sessionStartMs + fullSumMs + 20 * 60000;
    const winSpanMs = Math.max(60000, winEndMs - winStartMs);
    const pctOf = (ms) => Math.max(0, Math.min(100, ((ms - winStartMs) / winSpanMs) * 100));

    // Dynamic Scale (persisted pinch-to-zoom or smart default based on timer span)
    const s2PxPerHour = getActiveTimelinePxPerHour(winSpanMs);
    const s2InnerWidthPx = Math.max(0, Math.round((winSpanMs / 3600000) * s2PxPerHour));
    const tickStepMin = getTimelineTickStepMin(s2PxPerHour);
    const tickStepMs = tickStepMin * 60000;

    // Deadline pins + Timer End pin (same lane layout as running timer horizontal calendar)
    const deadlinePins = [];
    gates.forEach((g) => {
      if (g.dueMs >= winStartMs && g.dueMs <= winEndMs) {
        deadlinePins.push({
          pct: pctOf(g.dueMs),
          cls: g.isLate ? 'late' : 'ok',
          isTimerEnd: false,
          timeShort: fmtShort(g.dueMs),
          taskTitle: g.taskTitle,
          label: `${formatDueByDisplay(g.dueBy)} · ${g.taskTitle}`,
          gate: g,
        });
      }
    });
    if (timerEndMs >= winStartMs && timerEndMs <= winEndMs) {
      const timerEndFull = formatTimeInZone(new Date(timerEndMs), state.timezone, false);
      deadlinePins.push({
        pct: pctOf(timerEndMs),
        cls: timerOverByMs > 60000 ? 'late' : 'timer-end',
        isTimerEnd: true,
        overByMs: timerOverByMs,
        timeShort: fmtShort(timerEndMs),
        timeFull: timerEndFull,
        taskTitle: 'Timer End',
        label: `${timerEndFull} · Timer End`,
      });
    }

    const pinLayout = buildHorizontalCalendarPins(deadlinePins, 's2_hcal');

    const axisTicks = [
      `<span class="hcal-tick-lbl edge-left" style="left:0%">${escapeHtml(fmtShort(winStartMs))}</span>`,
      `<span class="hcal-tick-lbl edge-right" style="right:0%">${escapeHtml(fmtShort(winEndMs))}</span>`,
    ];
    const gridLines = [];
    const effectiveW = Math.max(s2InnerWidthPx, 600);
    let lastTickPx = 0;
    const firstTick = Math.ceil(winStartMs / tickStepMs) * tickStepMs;
    for (let t = firstTick; t < winEndMs - tickStepMs * 0.25; t += tickStepMs) {
      const pct = pctOf(t);
      const px = (pct / 100) * effectiveW;
      if (px >= 64 && px <= effectiveW - 64) {
        gridLines.push(`<span class="hcal-grid-line" style="left:${pct.toFixed(2)}%"></span>`);
        if (px - lastTickPx >= 72) {
          axisTicks.push(`<span class="hcal-tick-lbl" style="left:${pct.toFixed(2)}%">${escapeHtml(fmtShort(t))}</span>`);
          lastTickPx = px;
        }
      }
    }

    const visibleSegs = allSegments.filter((seg) => seg.endMs > winStartMs && seg.startMs < winEndMs);
    const rowStepPx = visibleSegs.length > 0 ? Math.max(18, Math.min(28, Math.floor(220 / visibleSegs.length))) : 28;
    const bodyHeightPx = Math.max(112, visibleSegs.length * rowStepPx + 36);

    const blocksHtml = visibleSegs
      .map((seg, idx) => {
        const clampedStart = Math.max(winStartMs, seg.startMs);
        const clampedEnd = Math.min(winEndMs, seg.endMs);
        const leftPct = Math.max(0, Math.min(98.5, pctOf(clampedStart)));
        const widthPct = Math.max(0.2, Math.min(100 - leftPct, pctOf(clampedEnd) - leftPct));
        const rightPct = Math.min(99.5, leftPct + widthPct);
        const rowTop = idx * rowStepPx + 5;
        const durStr = formatEstMinutes(Math.max(1, Math.round(seg.ms / 60000)));
        const cls = [
          'hcal-event',
          `status-${seg.status}`,
          seg.isLate ? 'is-late' : seg.dueBy ? 'has-due' : seg.isFlex ? 'is-flex' : '',
          seg.orGroup ? 'is-or' : '',
        ]
          .filter(Boolean)
          .join(' ');

        const rows = [
          { label: 'Window', value: `${fmtShort(seg.startMs)} – ${fmtShort(seg.endMs)}` },
          { label: 'Duration', value: durStr },
        ];
        if (seg.dueBy) rows.push({ label: 'Finish by', value: formatDueByDisplay(seg.dueBy) });
        if (seg.orGroup && seg.orPartnerTitles && seg.orPartnerTitles.length) {
          rows.push({ label: `${seg.orGroup} · ${seg.orSide}`, value: `Skips: ${seg.orPartnerTitles.join(', ')}` });
        }
        const orPrefix = seg.orGroup ? `${seg.orGroup} · ` : '';
        const hoverKey = registerHoverCard(`s2_hcal_${idx}`, {
          title: seg.title,
          roleLabel: seg.orGroup ? `${seg.orGroup} · ${seg.orSide}` : seg.dueBy ? 'Deadline' : seg.isFlex ? 'Flexible' : 'Fixed',
          roleCls: seg.isLate ? 'required' : seg.dueBy ? 'clock' : seg.isFlex ? 'flex' : 'fixed',
          rows,
          statusText: seg.isLate
            ? `Projected +${formatEstMinutes(Math.ceil(seg.lateByMs / 60000))} past deadline`
            : seg.orGroup
              ? 'Conditional OR task — completing this auto-skips its alternative'
              : 'Planned in order',
          statusCls: seg.isLate ? 'late' : 'info',
        });

        const words = (orPrefix + seg.title).trim().split(/\s+/);
        const cappedTitle = words.length > 5 ? `${words.slice(0, 5).join(' ')}…` : words.join(' ');
        const showInside = widthPct >= 14;
        const shortLabel = `${escapeHtml(cappedTitle)} <small>${escapeHtml(durStr)}</small>`;
        const placeSideLeft = rightPct > 55;
        const sideLabelHtml = showInside
          ? ''
          : placeSideLeft
            ? `<span class="hcal-side-lbl side-left" data-hover-key="${hoverKey}" style="right:${(100 - leftPct + 0.8).toFixed(2)}%">${shortLabel}</span>`
            : `<span class="hcal-side-lbl side-right" data-hover-key="${hoverKey}" style="left:calc(${leftPct.toFixed(2)}% + max(${widthPct.toFixed(2)}%, 22px) + 6px)">${shortLabel}</span>`;

        return `<div class="hcal-row" draggable="true" data-hcal-task-id="${escapeHtml(seg.id)}" style="top:${rowTop - 3}px;height:${rowStepPx}px">
          <div class="${cls}" data-hover-key="${hoverKey}" style="left:${leftPct.toFixed(2)}%;width:${widthPct.toFixed(2)}%">
            ${showInside ? `<span class="hcal-ev-title">${escapeHtml(orPrefix + seg.title)}</span><span class="hcal-ev-dur">${escapeHtml(durStr)}</span>` : ''}
          </div>
          ${sideLabelHtml}
        </div>`;
      })
      .join('');

    const toolbarHtml = '';

    const isCollapsed = localStorage.getItem('focusKeep_calendarCollapsed') === '1';
    const chevronSvg = '<svg class="mono-icon hcal-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>';
    const collapseHeaderHtml = `
      <button type="button" class="hcal-collapse-bar" data-hcal-toggle-collapse aria-expanded="${!isCollapsed}">
        <span class="hcal-collapse-left">${chevronSvg}<span>Timeline</span></span>
      </button>
    `;

    const prevS2Vp = el.taskPlanClockBar.querySelector('.hcal-scroll-viewport');
    let prevS2Scroll = prevS2Vp ? prevS2Vp.scrollLeft : 0;
    let prevS2ScrollTop = prevS2Vp ? prevS2Vp.scrollTop : 0;
    if (!prevS2Vp) {
      try {
        const saved = JSON.parse(localStorage.getItem('focuskeep_hcal_scroll_s2') || 'null');
        if (saved) {
          prevS2Scroll = Number(saved.left) || 0;
          prevS2ScrollTop = Number(saved.top) || 0;
        }
      } catch (_) { }
    }
    el.taskPlanClockBar.innerHTML = `
      <div class="hcal-wrap ${isCollapsed ? 'is-collapsed' : ''}">
        ${collapseHeaderHtml}
        <div class="hcal-collapsible-content">
          <div class="hcal-collapsible-inner">
            ${toolbarHtml}
            <div class="hcal-scroll-viewport" style="height:${getSavedTimelineHeightPx(bodyHeightPx)}px">
              <div class="hcal-scroll-inner" style="width:${s2InnerWidthPx}px;min-width:100%;">
                ${pinLayout.topBandHtml}
                <div class="hcal-axis">${axisTicks.join('')}${pinLayout.markersHtml || ''}</div>
                <div class="hcal-body" style="height:${bodyHeightPx}px">
                  ${gridLines.join('')}
                  <div class="hcal-events-layer">${blocksHtml}</div>
                  ${pinLayout.linesHtml}
                </div>
                ${pinLayout.bottomBandHtml}
              </div>
            </div>
            <div class="hcal-resize-handle" title="Drag up or down to resize timeline height"><span></span></div>
          </div>
        </div>
      </div>
    `;
    el.taskPlanClockBar.classList.remove('hidden');

    const newS2Vp = el.taskPlanClockBar.querySelector('.hcal-scroll-viewport');
    if (newS2Vp) {
      newS2Vp.scrollLeft = prevS2Scroll;
      newS2Vp.scrollTop = prevS2ScrollTop;
      newS2Vp.addEventListener('scroll', () => {
        try {
          localStorage.setItem('focuskeep_hcal_scroll_s2', JSON.stringify({ left: newS2Vp.scrollLeft, top: newS2Vp.scrollTop }));
        } catch (_) { }
      }, { passive: true });
      attachTimelineSmoothWheelAndZoom(newS2Vp, winSpanMs, (ratio, cursorX) => {
        renderStep2HorizontalCalendar(sched, timerMs, true);
        const vp2 = el.taskPlanClockBar.querySelector('.hcal-scroll-viewport');
        if (vp2) vp2.scrollLeft = Math.max(0, ratio * vp2.scrollWidth - cursorX);
      });
    }
    wireTimelineHeightResizer(el.taskPlanClockBar);
    wireHorizontalCalendarCollapseToggle(el.taskPlanClockBar);
    wireHorizontalCalendarDragReorder(el.taskPlanClockBar);
  }

  function renderStep2Timeline(sched, timerMs) {
    if (el.taskPlanCalendar) {
      el.taskPlanCalendar.classList.add('hidden');
      el.taskPlanCalendar.innerHTML = '';
    }
    if (el.step2TimelineBar) {
      el.step2TimelineBar.classList.add('hidden');
      el.step2TimelineBar.innerHTML = '';
    }
    renderStep2HorizontalCalendar(sched, timerMs);
    renderStep2Conflicts(sched, timerMs);
  }

  function _unusedRenderStep2TimelineLegacy(sched, timerMs) {
    _scheduleHoverMap.clear();
    hideScheduleHoverCard();
    updatePlanViewToggleUI();
    renderStep2ClockBar(sched, timerMs);
    renderStep2Conflicts(sched, timerMs);
    renderStep2Calendar(sched, timerMs);
    if (!el.step2TimelineBar) return;
    const gates = sched.gates || [];
    if (!gates.length) {
      el.step2TimelineBar.classList.add('hidden');
      el.step2TimelineBar.innerHTML = '';
      return;
    }

    const cardsHtml = gates
      .map((g) => {
        const dueStr = formatDueByDisplay(g.dueBy);
        const fixedMin = Math.round(g.fixedMs / 60000);
        const winMin = Math.max(0, Math.round(g.windowMs / 60000));
        const flexEachMin = Math.round(g.flexPerOpenMs / 60000);
        const lateMin = Math.max(1, Math.round(g.lateByMs / 60000));
        const bufferMin = Math.round(g.bufferMs / 60000);

        let detail = '';
        if (g.isLate) {
          const flexNote = g.openCount > 0 ? ` · 0m left for ${g.openCount} flex` : '';
          detail = `${formatEstMinutes(fixedMin)} fixed in ${formatEstMinutes(winMin)} window${flexNote}`;
        } else if (g.taskCount === 1 && g.openCount === 1) {
          detail = `${formatEstMinutes(Math.max(1, winMin))} window`;
        } else {
          const bits = [`${g.taskCount} tasks`];
          if (fixedMin > 0) bits.push(`${formatEstMinutes(fixedMin)} fixed`);
          if (g.openCount > 0) bits.push(flexEachMin > 0 ? `~${formatEstMinutes(flexEachMin)}/flex` : `0m/flex`);
          else if (bufferMin >= 1) bits.push(`${formatEstMinutes(bufferMin)} buffer`);
          detail = bits.join(' · ');
        }

        const statusHtml = g.isLate
          ? `<span class="gate-status late">⚠️ +${formatEstMinutes(lateMin)} late</span>`
          : `<span class="gate-status ok">✓ Fits</span>`;

        return `
          <div class="checkpoint-gate-card ${g.isLate ? 'late' : 'ok'}">
            <div class="gate-top">
              <span class="gate-title">🚩 ${escapeHtml(dueStr)} · ${escapeHtml(g.taskTitle)}</span>
              ${statusHtml}
            </div>
            <div class="gate-meta">${escapeHtml(detail)}</div>
          </div>
        `;
      })
      .join('');

    el.step2TimelineBar.innerHTML = `<div class="checkpoint-gates-grid">${cardsHtml}</div>`;
    el.step2TimelineBar.classList.remove('hidden');
  }

  function isClockBasedSession() {
    return Boolean(
      state.pinnedEndEpochMs > 0 ||
      (state.tasks || []).some((t) => !t.skippedByOr && Boolean(t.dueBy) && (!t.completed || state.status !== 'idle'))
    );
  }

  var _lastFocusTimelineKey = '';
  var _focusTimelineFollowNow = true;
  var _focusTimelineSavedScrollLeft = (() => {
    try { return Number((JSON.parse(localStorage.getItem('focuskeep_hcal_scroll_focus') || 'null') || {}).left) || 0; } catch (_) { return 0; }
  })();
  var _focusTimelineSavedScrollTop = (() => {
    try { return Number((JSON.parse(localStorage.getItem('focuskeep_hcal_scroll_focus') || 'null') || {}).top) || 0; } catch (_) { return 0; }
  })();
  var _hcalUserScrollingUntil = 0;
  var _hcalPointerDown = false;

  function getDefaultTimelinePxPerHour(winSpanMs) {
    const hrs = winSpanMs / 3600000;
    if (hrs <= 1.2) return 320;
    if (hrs <= 4.2) return 200;
    if (hrs <= 12.2) return 130;
    return 110;
  }

  function getActiveTimelinePxPerHour(winSpanMs) {
    if (!state.timelinePxPerHour) {
      try {
        const savedPx = parseInt(localStorage.getItem('focuskeep_timeline_px_per_hr') || '0', 10);
        if (savedPx >= 40 && savedPx <= 480) state.timelinePxPerHour = savedPx;
      } catch (_) { }
    }
    if (state.timelinePxPerHour && state.timelinePxPerHour >= 40 && state.timelinePxPerHour <= 480) {
      return state.timelinePxPerHour;
    }
    return getDefaultTimelinePxPerHour(winSpanMs);
  }

  function getTimelineTickStepMin(pxPerHour) {
    if (pxPerHour >= 360) return 10;
    if (pxPerHour >= 240) return 15;
    if (pxPerHour >= 140) return 30;
    if (pxPerHour >= 75) return 60;
    if (pxPerHour >= 48) return 120;
    return 180;
  }

  function getSavedTimelineHeightPx(contentHeightPx = 0) {
    try {
      const h = parseInt(localStorage.getItem('focuskeep_timeline_manual_height_px') || '0', 10);
      if (h >= 100 && h <= 900) return h;
    } catch (_) { }
    if (contentHeightPx > 0) {
      return Math.min(340, Math.max(120, Math.round(contentHeightPx + 42)));
    }
    return 150;
  }

  function wireTimelineHeightResizer(containerEl) {
    if (!containerEl) return;
    const handle = containerEl.querySelector('.hcal-resize-handle');
    const vp = containerEl.querySelector('.hcal-scroll-viewport');
    if (!handle || !vp || handle._bound) return;
    handle._bound = true;
    handle.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      _hcalPointerDown = true;
      const startY = e.clientY;
      const startH = vp.getBoundingClientRect().height;
      let lastH = Math.max(100, Math.min(900, Math.round(startH)));
      const onMove = (ev) => {
        lastH = Math.max(100, Math.min(900, Math.round(startH + (ev.clientY - startY))));
        vp.style.height = `${lastH}px`;
        try { localStorage.setItem('focuskeep_timeline_manual_height_px', String(lastH)); } catch (_) { }
      };
      const onUp = () => {
        _hcalPointerDown = false;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        window.removeEventListener('blur', onUp);
        try { localStorage.setItem('focuskeep_timeline_manual_height_px', String(lastH)); } catch (_) { }
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
      window.addEventListener('blur', onUp);
    });
  }

  function updateTimelineAutoFitY() { /* disabled: manual resize handle active */ }

  function attachTimelineSmoothWheelAndZoom(vp, winSpanMs, rerenderFn) {
    if (!vp || vp._hcalWheelBound) return;
    vp._hcalWheelBound = true;
    vp.addEventListener('pointerdown', () => {
      _hcalUserScrollingUntil = Date.now() + 1200;
    }, { passive: true });
    vp.addEventListener('scroll', () => {
      _hcalUserScrollingUntil = Date.now() + 1200;
    }, { passive: true });
    let zoomSettleTimer = null;
    vp.addEventListener('wheel', (e) => {
      if (e.ctrlKey) {
        _hcalUserScrollingUntil = Date.now() + 500;
        e.preventDefault();
        const curPx = getActiveTimelinePxPerHour(winSpanMs);
        const factor = Math.exp(-e.deltaY * 0.0045);
        const nextPx = Math.max(40, Math.min(480, curPx * factor));
        if (Math.abs(nextPx - curPx) < 0.01) return;
        const rect = vp.getBoundingClientRect();
        const cursorX = e.clientX - rect.left;
        const absX = vp.scrollLeft + cursorX;
        const ratio = vp.scrollWidth > 0 ? absX / vp.scrollWidth : 0;
        state.timelinePxPerHour = nextPx;
        const inner = vp.querySelector('.hcal-scroll-inner');
        if (inner) {
          const newWidthPx = Math.max(vp.clientWidth, Math.round((winSpanMs / 3600000) * nextPx));
          inner.style.width = `${newWidthPx}px`;
          vp.scrollLeft = Math.max(0, ratio * newWidthPx - cursorX);
        }
        try { localStorage.setItem('focuskeep_timeline_px_per_hr', String(Math.round(nextPx))); } catch (_) { }
        if (zoomSettleTimer) clearTimeout(zoomSettleTimer);
        zoomSettleTimer = setTimeout(() => {
          zoomSettleTimer = null;
          _hcalUserScrollingUntil = 0;
          if (typeof rerenderFn === 'function') {
            const curRatio = vp.scrollWidth > 0 ? (vp.scrollLeft + cursorX) / vp.scrollWidth : ratio;
            rerenderFn(curRatio, cursorX);
          }
        }, 150);
        return;
      }
      _hcalUserScrollingUntil = Date.now() + 1200;
    }, { passive: false });
  }

  function renderFocusLiveTimeline(sched, elapsedMs) {
    if (!el.focusProgressSegments || !el.focusTimelineLabels || _isHorizontalCalendarDragging || _hcalPointerDown || Date.now() < _hcalUserScrollingUntil) return;
    const totalMs = state.totalMs || 0;
    const allTasks = state.tasks || [];
    const trackEl = el.focusProgressSegments.parentElement;
    if (totalMs <= 0 || allTasks.length === 0) {
      if (trackEl) trackEl.classList.remove('hidden');
      el.focusProgressSegments.innerHTML = '';
      el.focusTimelineLabels.classList.add('hidden');
      el.focusTimelineLabels.innerHTML = '';
      _lastFocusTimelineKey = '';
      return;
    }

    // Hide the old thin bar and render the unified Google Calendar-style Horizontal Live Timeline!
    if (trackEl) trackEl.classList.add('hidden');

    const isClockBased = isClockBasedSession();
    const isClockPaused = state.status === 'paused' && isClockBased;
    let nowMs;
    let sessionStartMs;
    if (isClockBased && state.sessionOriginEpochMs > 0) {
      nowMs = Date.now();
      sessionStartMs = state.sessionOriginEpochMs;
    } else if (state.status === 'paused' && state.pausedAtEpochMs > 0) {
      nowMs = state.pausedAtEpochMs;
      sessionStartMs = state.pausedAtEpochMs - elapsedMs;
    } else {
      nowMs = Date.now();
      sessionStartMs = nowMs - elapsedMs;
    }

    // Build full-session timeline:
    // 1) Completed tasks: anchored to exact wall-clock [startedAt, completedAt]
    // 2) Active task: anchored to exact startedAt, expands live to at least NOW so upcoming tasks push forward!
    // 3) Clock-only deadline tasks (dueBy set, no estMinutes): shown as dashed 🚩 line + name only (no box row!)
    const completed = allTasks
      .filter((t) => t.completed)
      .slice()
      .sort((a, b) => (a.completedAt || 0) - (b.completedAt || 0));
    const completedSpentMs = completed.reduce((s, t) => s + Math.max(0, t.spentMs || 0), 0);
    let totalSavedMin = 0;
    const allSegments = [];
    let lastDoneEndMs = sessionStartMs;
    completed.forEach((t) => {
      if (t.dueBy && !t.estMinutes) return;
      if (!t.completedAt) t.completedAt = nowMs;
      const isParallelDone = Boolean(t.isParallelRunner && (t.startedAtElapsedMs != null || t.startedAtEpochMs));
      const hasOwnStart = (!isClockBased && t.startedAtElapsedMs != null) || Boolean(t.startedAtEpochMs);
      const rawStartMs = hasOwnStart
        ? ((!isClockBased && t.startedAtElapsedMs != null) ? sessionStartMs + t.startedAtElapsedMs : t.startedAtEpochMs)
        : lastDoneEndMs;
      const rawEndMs = (!isClockBased && t.completedAtElapsedMs != null)
        ? sessionStartMs + t.completedAtElapsedMs
        : (!isClockBased && t.completedAt < rawStartMs + 30000 && t.spentMs > 30000)
          ? rawStartMs + t.spentMs
          : (t.completedAtEpochMs || t.completedAt);
      const startMs = isParallelDone
        ? Math.max(sessionStartMs, rawStartMs)
        : lastDoneEndMs;
      const rawDur = Math.max(1000, rawEndMs - rawStartMs);
      const endMs = Math.min(
        nowMs,
        Math.max(startMs + 1000, rawEndMs)
      );
      const dur = Math.max(1000, endMs - startMs);
      if (!isParallelDone) lastDoneEndMs = Math.max(lastDoneEndMs, endMs);
      const estMs = t.estMinutes ? t.estMinutes * 60000 : 0;
      const savedMin = estMs > 0 ? Math.round((estMs - (t.spentMs || dur)) / 60000) : null;
      if (savedMin !== null) totalSavedMin += savedMin;
      allSegments.push({
        id: t.id,
        title: t.title,
        ms: dur,
        startMs,
        endMs,
        pauseSpans: Array.isArray(t.pauseSpans) ? t.pauseSpans : [],
        status: 'done',
        isParallel: Boolean(t.isParallelRunner),
        dueBy: t.dueBy,
        dueMs: null,
        lateByMs: 0,
        savedMin,
        completedAt: t.completedAt,
        isFlex: !t.estMinutes,
        isLate: false,
      });
    });

    let expandedFirstOpen = false;
    let upcomingCursorMs = Math.max(sessionStartMs, lastDoneEndMs);
    const enclosingGateDueByIdx = new Array(sched.items.length).fill(null);
    const overallDeadlineMs = state.pinnedEndEpochMs || (sessionStartMs + Math.max(0, state.totalMs || 0));
    let nextGateDue = overallDeadlineMs > 0 ? overallDeadlineMs : null;
    for (let i = sched.items.length - 1; i >= 0; i--) {
      if (sched.items[i].dueMs !== null) nextGateDue = sched.items[i].dueMs;
      enclosingGateDueByIdx[i] = nextGateDue;
    }

    sched.items.forEach((it, idx) => {
      // Clock-only milestone (has Finish By deadline, no Side Time estimate) -> vertical 🚩 line only, no box!
      if (it.dueMs !== null && !it.task.estMinutes) {
        if (it.dueMs > upcomingCursorMs) {
          upcomingCursorMs = it.dueMs;
        }
        return;
      }
      const isActiveTask = !expandedFirstOpen && !it.isParallel;
      let dur = isActiveTask && it.task.estMinutes
        ? Math.max(0, it.task.estMinutes * 60000)
        : Math.max(0, it.allocatedMs || 0);
      let startMs;
      let endMs;
      // Active task starts right where the previous task ended (never pushed forward!); only its end expands if NOW passes it or while paused on a clock-based session.
      let taskPauseSpans = [];
      if (isActiveTask) {
        expandedFirstOpen = true;
        const hasActiveStart = (!isClockBased && it.task.startedAtElapsedMs != null) || Boolean(it.task.startedAtEpochMs);
        const ownActiveStartMs = hasActiveStart
          ? ((!isClockBased && it.task.startedAtElapsedMs != null) ? sessionStartMs + it.task.startedAtElapsedMs : it.task.startedAtEpochMs)
          : upcomingCursorMs;
        startMs = Math.max(sessionStartMs, lastDoneEndMs, upcomingCursorMs);
        if (isClockBased) {
          const recorded = Array.isArray(it.task.pauseSpans) ? it.task.pauseSpans : [];
          taskPauseSpans = recorded.map((sp) => ({ start: sp.start, end: sp.end }));
          if (isClockPaused && state.pausedAtEpochMs > 0 && nowMs > state.pausedAtEpochMs) {
            taskPauseSpans.push({ start: state.pausedAtEpochMs, end: nowMs });
          }
          const totalPauseMs = taskPauseSpans.reduce((sum, sp) => sum + Math.max(0, sp.end - sp.start), 0);
          endMs = Math.max(nowMs, startMs + dur + totalPauseMs);
        } else {
          endMs = Math.max(nowMs, startMs + dur);
        }
        if (it.isFlexible) {
          const activeGateDueMs = enclosingGateDueByIdx[idx];
          if (activeGateDueMs !== null && overallDeadlineMs > 0 && activeGateDueMs < overallDeadlineMs && startMs < activeGateDueMs) {
            let remFlexInGate = 0;
            let remFixedInGate = 0;
            for (let j = idx; j < sched.items.length; j++) {
              const jt = sched.items[j];
              if (jt.dueMs !== null) {
                if (!jt.isParallel && jt.task.estMinutes) remFixedInGate += Math.max(0, jt.allocatedMs || 0);
                break;
              }
              if (!jt.isParallel) {
                if (jt.isFlexible) remFlexInGate++;
                else remFixedInGate += Math.max(0, jt.allocatedMs || 0);
              }
            }
            const segShareMs = remFlexInGate > 0
              ? Math.max(0, Math.floor((activeGateDueMs - startMs - remFixedInGate) / remFlexInGate))
              : it.allocatedMs;
            endMs = Math.max(nowMs, startMs + segShareMs);
          } else {
            const hasMoreFlex = sched.items.slice(idx + 1).some((jt) => !jt.isParallel && jt.dueMs === null && jt.isFlexible);
            endMs = !hasMoreFlex ? Math.max(nowMs, nowMs + it.allocatedMs) : Math.max(nowMs, startMs + it.allocatedMs);
          }
          dur = Math.max(0, endMs - startMs);
        } else {
          dur = Math.max(60000, endMs - startMs);
        }
        upcomingCursorMs = endMs;
      } else if (it.isParallel) {
        startMs = (!isClockBased && it.task.startedAtElapsedMs != null)
          ? sessionStartMs + it.task.startedAtElapsedMs
          : (it.task.startedAtEpochMs || nowMs);
        endMs = Math.max(nowMs, startMs + dur);
        dur = Math.max(60000, endMs - startMs);
      } else {
        // Non-active, unstarted tasks start right where the previous task ended and get pushed right as the active task stretches!
        startMs = Math.max(upcomingCursorMs, nowMs);
        const gateDueMs = enclosingGateDueByIdx[idx];
        if (it.isFlexible && gateDueMs !== null && startMs <= gateDueMs) {
          let remFlexInGate = 0;
          let remFixedInGate = 0;
          for (let j = idx; j < sched.items.length; j++) {
            const jt = sched.items[j];
            if (jt.dueMs !== null) {
              if (!jt.isParallel && jt.task.estMinutes) remFixedInGate += Math.max(0, jt.allocatedMs || 0);
              break;
            }
            if (!jt.isParallel) {
              if (jt.isFlexible) remFlexInGate++;
              else remFixedInGate += Math.max(0, jt.allocatedMs || 0);
            }
          }
          if (remFlexInGate > 0) {
            dur = Math.max(0, Math.floor((gateDueMs - startMs - remFixedInGate) / remFlexInGate));
          }
        }
        endMs = startMs + dur;
        if (it.isFlexible && gateDueMs !== null && startMs <= gateDueMs && endMs > gateDueMs) {
          endMs = gateDueMs;
          dur = Math.max(0, endMs - startMs);
        }
        upcomingCursorMs = endMs;
      }
      allSegments.push({
        id: it.task.id,
        title: it.task.title,
        ms: dur,
        startMs,
        endMs,
        pauseSpans: taskPauseSpans,
        workSpans: Array.isArray(it.task.workSpans) ? it.task.workSpans : [],
        status: idx === 0 ? 'active' : 'upcoming',
        isParallel: Boolean(it.isParallel),
        dueBy: it.task.dueBy,
        dueMs: it.dueMs,
        lateByMs: it.lateByMs || 0,
        savedMin: null,
        completedAt: null,
        isFlex: it.isFlexible,
        isLate: it.dueMs !== null && it.lateByMs > 60000,
        orGroup: it.task.orGroup || null,
        orSide: it.task.orSide || null,
        orPartnerTitles: getOrPartners(it.task).map((p) => p.title),
      });
    });

    // Place parallel running tasks on the top row above the primary active task
    const doneSegs = allSegments.filter((s) => s.status === 'done' && !s.isParallel);
    const parallelSegs = allSegments.filter((s) => s.isParallel);
    const otherSegs = allSegments.filter((s) => s.status !== 'done' && !s.isParallel);
    allSegments.length = 0;
    allSegments.push(...parallelSegs, ...doneSegs, ...otherSegs);

    const maxSegEndMs = allSegments.reduce((mx, seg) => Math.max(mx, seg.endMs || sessionStartMs), sessionStartMs);
    const maxGateDueMs = (sched.gates || []).reduce((mx, g) => Math.max(mx, g.dueMs || sessionStartMs), sessionStartMs);
    const maxEventEndMs = Math.max(maxSegEndMs, maxGateDueMs);
    const timerEndMs = isClockBased && state.pinnedEndEpochMs > 0 ? state.pinnedEndEpochMs : nowMs + Math.max(0, totalMs - elapsedMs);
    const fullSumMs = Math.max(totalMs, maxEventEndMs - sessionStartMs, 1);
    const timerOverByMs = Math.max(0, maxSegEndMs - timerEndMs);
    const fmtShort = (ms) => formatTimeInZone(new Date(ms), state.timezone, false);

    // Zoom window: 'all' shows full session; '1h' zooms into [now - 5m .. now + 55m]
    const isZoom1h = state.focusCalZoom === '1h' && fullSumMs > 65 * 60000;
    const viewStartMs = sessionStartMs;
    const viewSpanMs = fullSumMs + 20 * 60000;
    const viewEndMs = viewStartMs + viewSpanMs;
    const pctOf = (ms) => ((ms - viewStartMs) / viewSpanMs) * 100;
    const nowPct = Math.max(0, Math.min(100, pctOf(nowMs)));

    const deadlinePins = (sched.gates || [])
      .map((g) => {
        const pinPct = pctOf(g.dueMs);
        const pinCls = g.isLate ? 'late' : (g.bufferMs >= 0 && g.bufferMs <= 4 * 60000 ? 'tight' : 'ok');
        return {
          pct: pinPct,
          cls: pinCls,
          icon: '🚩',
          gate: g,
          dueMs: g.dueMs,
          timeShort: fmtShort(g.dueMs),
          timeFull: formatDueByDisplay(g.dueBy),
          taskTitle: g.taskTitle,
          label: `${formatDueByDisplay(g.dueBy)} · ${g.taskTitle}`,
        };
      })
      .filter((p) => p.pct >= 0 && p.pct <= 100);

    // Always show the set Timer End limit (whether set in minutes or clock time) as a vertical pin so overrun is visible
    const timerEndPct = pctOf(timerEndMs);
    if (timerEndPct >= 0 && timerEndPct <= 100) {
      const timerEndFull = formatTimeInZone(new Date(timerEndMs), state.timezone, false);
      deadlinePins.push({
        pct: timerEndPct,
        cls: timerOverByMs > 30000 ? 'late' : 'timer-end',
        icon: '🏁',
        isTimerEnd: true,
        overByMs: timerOverByMs,
        timeShort: fmtShort(timerEndMs),
        timeFull: timerEndFull,
        taskTitle: 'Timer End',
        label: `${timerEndFull} · Timer End`,
      });
    }

    const visibleSegments = state.focusHideCompleted
      ? allSegments.filter((s) => s.status !== 'done')
      : allSegments;

    const key =
      allSegments.map((s) => `${s.id}|${Math.round(s.ms / 15000)}|${s.status}|${s.isLate}`).join(';') +
      `|n${Math.round(nowPct * 4)}|t${Math.floor(nowMs / 15000)}|hc${state.focusHideCompleted ? 1 : 0}|z${state.focusCalZoom}|p${deadlinePins.map((p) => `${Math.round(p.pct)}:${p.cls}`).join(',')}`;
    if (key === _lastFocusTimelineKey) return;
    _lastFocusTimelineKey = key;

    // 1. Collision-Free Horizontal Clock Axis Ticks (enforces >=12% gap so labels NEVER squish!)
    const stepMin = isZoom1h ? 15 : viewSpanMs > 150 * 60000 ? 30 : viewSpanMs > 60 * 60000 ? 15 : 10;
    const stepMs = stepMin * 60000;
    const firstTick = Math.ceil(viewStartMs / stepMs) * stepMs;
    const axisTicks = [
      `<span class="hcal-tick-lbl edge-left" style="left:0%">${escapeHtml(fmtShort(viewStartMs))}</span>`,
      `<span class="hcal-tick-lbl edge-right" style="right:0%">${escapeHtml(fmtShort(viewEndMs))}</span>`,
    ];
    const gridLines = [];
    let lastTickPct = 0;
    for (let t = firstTick; t < viewEndMs - stepMs * 0.25; t += stepMs) {
      const pct = pctOf(t);
      const tooCloseToPin = deadlinePins.some((p) => Math.abs(p.pct - pct) < 11);
      if (pct >= 11 && pct <= 89) {
        gridLines.push(`<span class="hcal-grid-line" style="left:${pct.toFixed(2)}%"></span>`);
        if (pct - lastTickPct >= 12 && !tooCloseToPin) {
          axisTicks.push(`<span class="hcal-tick-lbl" style="left:${pct.toFixed(2)}%">${escapeHtml(fmtShort(t))}</span>`);
          lastTickPct = pct;
        }
      }
    }

    // 2. Multi-Row Horizontal Gantt Calendar
    const rowStepPx = visibleSegments.length > 0 ? Math.max(20, Math.min(36, Math.floor(240 / visibleSegments.length))) : 36;
    const bodyHeightPx = Math.max(112, visibleSegments.length * rowStepPx + 36);
    // Compute absolute start/end ms for every segment using exact wall-clock startMs/endMs
    const segTimingMap = new Map();
    allSegments.forEach((seg, idx) => {
      segTimingMap.set(seg.id, { start: seg.startMs, end: seg.endMs, origIdx: idx });
    });

    const blocksHtml = visibleSegments
      .map((seg, visIdx) => {
        const tm = segTimingMap.get(seg.id);
        const segStart = tm.start;
        const segEnd = tm.end;
        const origIdx = tm.origIdx;
        const rawLeft = pctOf(segStart);
        const rawRight = pctOf(segEnd);
        const leftPct = Math.max(0, Math.min(99.5, rawLeft));
        const effWidth = Math.max(0.05, Math.min(100 - leftPct, rawRight - leftPct));
        const rightPct = Math.min(99.5, leftPct + effWidth);
        const mins = Math.max(1, Math.round(seg.ms / 60000));
        const rowTop = visIdx * rowStepPx + 5;
        const labelInside = effWidth >= 16;
        const cls = [
          'hcal-event',
          `status-${seg.status}`,
          seg.isLate ? 'is-late' : seg.dueBy ? 'has-due' : seg.isFlex ? 'is-flex' : '',
          seg.status === 'upcoming' ? 'is-clickable' : '',
          labelInside ? 'has-inside-label' : 'is-narrow-bar',
        ]
          .filter(Boolean)
          .join(' ');
        const prefix = seg.status === 'done' ? '' : `${origIdx + 1}. `;
        const roleLabel =
          seg.status === 'done' ? 'Completed' : seg.status === 'active' ? 'Active Now' : seg.isFlex ? 'Flexible' : 'Upcoming';
        const rows = [
          { label: 'Window', value: `${fmtShort(segStart)} – ${fmtShort(segEnd)} (${seg.isFlex ? '~' : ''}${formatEstMinutes(mins)})` },
        ];
        if (seg.status === 'done' && seg.completedAt) {
          rows.push({ label: 'Done at', value: formatTimeInZone(new Date(seg.completedAt), state.timezone, false) });
        }
        if (seg.savedMin !== null && seg.savedMin !== 0) {
          rows.push({
            label: seg.savedMin > 0 ? 'Time saved' : 'Over estimate',
            value: seg.savedMin > 0 ? `+${formatEstMinutes(seg.savedMin)} early` : `+${formatEstMinutes(Math.abs(seg.savedMin))} over`,
          });
        }
        if (seg.dueBy) rows.push({ label: 'Finish by', value: formatDueByDisplay(seg.dueBy) });
        const hKey = registerHoverCard(`focus_tl_${origIdx}`, {
          title: `${prefix}${seg.title}`,
          roleLabel: seg.isParallel ? 'Parallel' : roleLabel,
          roleCls: seg.isLate ? 'required' : (seg.status === 'active' || seg.isParallel) ? 'both' : seg.dueBy ? 'clock' : 'fixed',
          rows,
          statusText: seg.isLate
            ? `⚠️ Projected +${formatEstMinutes(Math.max(1, Math.round(seg.lateByMs / 60000)))} past deadline`
            : seg.status === 'done'
              ? '✓ Completed (click ↺ to undo)'
              : seg.isParallel
                ? '🔀 Running in parallel'
                : seg.status === 'active'
                  ? '⏱ Currently in progress'
                  : 'Click bar to switch to this task now',
          statusCls: seg.isLate ? 'late' : seg.status === 'done' ? 'ok' : 'info',
        });

        const undoBtnHtml =
          seg.status === 'done'
            ? `<button type="button" class="hcal-undo-btn" data-undo-task-id="${escapeHtml(seg.id)}" title="Reopen task">↺</button>`
            : '';

        const fWords = seg.title.trim().split(/\s+/);
        const fCappedTitle = fWords.length > 4 ? `${fWords.slice(0, 4).join(' ')}…` : fWords.join(' ');
        let sideLabelHtml = '';
        if (!labelInside) {
          if (rightPct > 78) {
            const fromRight = Math.max(1, 100 - leftPct);
            sideLabelHtml = `<span class="hcal-side-lbl flip-left" data-hover-key="${hKey}" style="right:calc(${fromRight.toFixed(2)}% + 4px)">${undoBtnHtml}<span class="hcal-side-name">${escapeHtml(prefix + fCappedTitle)}</span></span>`;
          } else {
            sideLabelHtml = `<span class="hcal-side-lbl" data-hover-key="${hKey}" style="left:calc(${rightPct.toFixed(2)}% + 4px)"><span class="hcal-side-name">${escapeHtml(prefix + fCappedTitle)}</span>${undoBtnHtml}</span>`;
          }
        }

        let lateGapHtml = '';
        if (seg.isLate && seg.dueMs) {
          const duePct = Math.max(0, Math.min(100, pctOf(seg.dueMs)));
          if (leftPct > duePct + 0.5) {
            lateGapHtml = `<span class="hcal-late-gap" style="left:${duePct.toFixed(2)}%;width:${(leftPct - duePct).toFixed(2)}%"></span>`;
          }
        }

        const switchAttr = seg.status === 'upcoming' ? `data-switch-task-id="${escapeHtml(seg.id)}"` : '';
        const rowCls = seg.status === 'done' ? 'hcal-row is-done' : 'hcal-row';
        const dragAttrs = seg.status !== 'done' ? `draggable="true" data-hcal-task-id="${escapeHtml(seg.id)}"` : '';
        const pauseStretchHtml = (seg.pauseSpans || [])
          .map((sp) => {
            const segDur = Math.max(1, segEnd - segStart);
            const pLeft = Math.max(0, Math.min(100, ((sp.start - segStart) / segDur) * 100));
            const pRight = Math.max(pLeft, Math.min(100, ((sp.end - segStart) / segDur) * 100));
            const pW = Math.max(0.5, pRight - pLeft);
            return `<span class="hcal-pause-stretch" data-block-type="Pause" data-block-title="${escapeHtml(seg.title)}" data-block-start="${sp.start}" data-block-end="${sp.end}" style="left:${pLeft.toFixed(2)}%;width:${pW.toFixed(2)}%" title="Paused stretch"></span>`;
          })
          .join('');
        const isParallelSeg = seg.status !== 'active' && seg.status !== 'done' && Array.isArray(state.parallelTaskIds) && state.parallelTaskIds.includes(seg.id);
        const evCls = isParallelSeg ? `${cls} is-parallel` : cls;
        const blockTypeLabel = isParallelSeg ? 'Parallel Task' : (seg.status === 'active' ? 'Active Task' : (seg.status === 'done' ? 'Completed' : 'Upcoming'));
        const workSpanHtml = (seg.workSpans || [])
          .map((ws) => {
            const wLeft = Math.max(0, Math.min(100, pctOf(ws.start)));
            const wRight = Math.max(wLeft, Math.min(100, pctOf(ws.end)));
            const wW = Math.max(0.5, wRight - wLeft);
            return `<div class="hcal-ev is-done" data-block-type="Completed Part" data-block-title="${escapeHtml(seg.title)}" data-block-start="${ws.start}" data-block-end="${ws.end}" style="left:${wLeft.toFixed(2)}%;width:${wW.toFixed(2)}%;opacity:0.75;"></div>`;
          })
          .join('');
        return `
          <div class="${rowCls}" ${dragAttrs} style="top:${rowTop - 3}px;height:${rowStepPx}px">
            ${lateGapHtml}
            ${workSpanHtml}
            <div class="${evCls}" data-hover-key="${hKey}" data-block-type="${blockTypeLabel}" data-block-title="${escapeHtml(seg.title)}" data-block-start="${segStart}" data-block-end="${segEnd}" ${switchAttr} style="left:${leftPct.toFixed(2)}%;width:${effWidth.toFixed(2)}%">
              ${pauseStretchHtml}
              ${labelInside ? `<span class="hcal-ev-title">${escapeHtml(prefix + seg.title)}</span>${undoBtnHtml ? `<span class="hcal-ev-dur">${undoBtnHtml}</span>` : ''}` : ''}
            </div>
            ${sideLabelHtml}
          </div>
        `;
      })
      .join('');

    // 3. Alternating Top & Bottom Deadline Callout Bands
    const focusPinLayout = buildHorizontalCalendarPins(deadlinePins, 'focus');
    const finalBodyHeightPx = Math.max(bodyHeightPx, 112);

    // 4. Compact Top Toolbar: Completed Collapse Toggle + Time Bank Pill + Zoom Toggle
    const toggleEyeSvg = state.focusHideCompleted
      ? '<svg class="mono-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>'
      : '<svg class="mono-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
    const toggleLabel = state.focusHideCompleted ? 'Show completed tasks' : 'Hide completed tasks';
    const completedToggleHtml =
      completed.length > 0
        ? `<button type="button" class="hcal-ctrl-pill" id="hcalToggleCompletedBtn" title="${toggleLabel}" aria-label="${toggleLabel}">✓ ${completed.length} done ${toggleEyeSvg}</button>`
        : '';
    const timeBankHtml = '';
    const nextUpcomingGate = (sched.gates || [])
      .filter((g) => g && g.dueMs && g.dueMs > nowMs)
      .sort((a, b) => a.dueMs - b.dueMs)[0] || null;
    const nextCpEl = document.getElementById('focusNextCheckpointPill');
    if (nextCpEl) {
      if (nextUpcomingGate) {
        const diffMs = nextUpcomingGate.dueMs - nowMs;
        const dueStr = formatDueByDisplay(nextUpcomingGate.dueBy);
        nextCpEl.classList.remove('hidden');
        nextCpEl.classList.toggle('urgent', diffMs <= 10 * 60000);
        nextCpEl.setAttribute('data-due-ms', String(nextUpcomingGate.dueMs));
        nextCpEl.setAttribute('title', `Due at ${dueStr}`);
        nextCpEl.innerHTML = `🚩 ${escapeHtml(nextUpcomingGate.taskTitle)} · <strong>in ${escapeHtml(formatExactCountdown(diffMs))}</strong>`;
      } else {
        nextCpEl.classList.add('hidden');
        nextCpEl.removeAttribute('data-due-ms');
        nextCpEl.innerHTML = '';
      }
    }
    const toolbarHtml =
      completedToggleHtml || timeBankHtml
        ? `<div class="hcal-toolbar"><div class="hcal-tb-left">${completedToggleHtml}${timeBankHtml}</div></div>`
        : '';

    const isFocusCollapsed = localStorage.getItem('focusKeep_calendarCollapsed') === '1';
    const fChevronSvg = '<svg class="mono-icon hcal-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>';
    const fNoteSvg = '<svg class="mono-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>';
    const mainNoteData = loadMainNote();
    const hasMainNote = Boolean((mainNoteData.body || '').trim());
    const fCollapseHeaderHtml = `
      <div class="hcal-header-row">
        <button type="button" class="hcal-collapse-bar" data-hcal-toggle-collapse aria-expanded="${!isFocusCollapsed}">
          <span class="hcal-collapse-left">${fChevronSvg}<span>Timeline</span></span>
        </button>
        <button type="button" id="hcalMainNoteBtn" class="hcal-main-note-btn ${hasMainNote ? 'has-note' : ''}" aria-label="Main Note">
          ${fNoteSvg}
        </button>
      </div>
    `;

    const fPxPerHour = getActiveTimelinePxPerHour(viewSpanMs);
    const fInnerWidthPx = Math.max(0, Math.round((viewSpanMs / 3600000) * fPxPerHour));
    el.focusTimelineLabels.innerHTML = `
      <div class="hcal-wrap ${isFocusCollapsed ? 'is-collapsed' : ''}">
        ${fCollapseHeaderHtml}
        <div class="hcal-collapsible-content">
          <div class="hcal-collapsible-inner">
            ${toolbarHtml ? `<div class="hcal-toolbar-row" style="display:flex;align-items:center;justify-content:space-between;gap:8px;">${toolbarHtml}</div>` : ''}
            <div class="hcal-scroll-viewport" style="height:${getSavedTimelineHeightPx(bodyHeightPx)}px">
              <div class="hcal-scroll-inner" style="width:${fInnerWidthPx}px;min-width:100%;">
                ${focusPinLayout.topBandHtml}
                <div class="hcal-axis">${axisTicks.join('')}${focusPinLayout.markersHtml || ''}<span class="hcal-axis-now" style="left:${nowPct.toFixed(2)}%"><span class="hcal-now-dot"></span><span class="hcal-now-time">${escapeHtml(isClockBased ? formatTimeInZone(new Date(nowMs), state.timezone, true) : formatClock(elapsedMs))}</span></span></div>
                <div class="hcal-body" style="height:${finalBodyHeightPx}px">
                  ${gridLines.join('')}
                  <div class="hcal-events-layer">${blocksHtml}</div>
                  <div class="hcal-elapsed-fill" style="width:${nowPct.toFixed(2)}%"></div>
                  ${focusPinLayout.linesHtml}
                  <div class="hcal-now-line" style="left:${nowPct.toFixed(2)}%"></div>
                </div>
                ${focusPinLayout.bottomBandHtml}
              </div>
            </div>
            <div class="hcal-resize-handle" title="Drag up or down to resize timeline height"><span></span></div>
          </div>
        </div>
      </div>
    `;
    el.focusTimelineLabels.classList.remove('hidden');

    const fVp = el.focusTimelineLabels.querySelector('.hcal-scroll-viewport');
    const fNowBtn = el.focusTimelineLabels.querySelector('#hcalFollowNowBtn');
    if (fVp) {
      let programmaticScroll = true;
      const maxLeft = Math.max(0, fVp.scrollWidth - fVp.clientWidth);
      const getFollowLeft = () => Math.max(0, Math.min(maxLeft, (nowPct / 100) * fVp.scrollWidth - fVp.clientWidth * 0.20));
      if (_focusTimelineFollowNow && maxLeft > 0) {
        fVp.scrollLeft = getFollowLeft();
        _focusTimelineSavedScrollLeft = fVp.scrollLeft;
      } else {
        fVp.scrollLeft = _focusTimelineSavedScrollLeft;
      }
      fVp.scrollTop = _focusTimelineSavedScrollTop;
      requestAnimationFrame(() => { programmaticScroll = false; });
      const disableFollow = () => { _focusTimelineFollowNow = false; };
      fVp.addEventListener('wheel', disableFollow, { passive: true });
      fVp.addEventListener('pointerdown', disableFollow, { passive: true });
      fVp.addEventListener('scroll', () => {
        _focusTimelineSavedScrollLeft = fVp.scrollLeft;
        _focusTimelineSavedScrollTop = fVp.scrollTop;
        if (!programmaticScroll && _focusTimelineFollowNow && Math.abs(fVp.scrollLeft - getFollowLeft()) > 2) {
          _focusTimelineFollowNow = false;
        }
        try {
          localStorage.setItem('focuskeep_hcal_scroll_focus', JSON.stringify({ left: fVp.scrollLeft, top: fVp.scrollTop }));
        } catch (_) { }
      }, { passive: true });
      attachTimelineSmoothWheelAndZoom(fVp, viewSpanMs, (ratio, cursorX) => {
        renderFocusLiveTimeline(sched, elapsedMs);
        const vp2 = el.focusTimelineLabels.querySelector('.hcal-scroll-viewport');
        if (vp2) {
          vp2.scrollLeft = Math.max(0, ratio * vp2.scrollWidth - cursorX);
          _focusTimelineSavedScrollLeft = vp2.scrollLeft;
        }
      });
      if (fNowBtn) {
        fNowBtn.classList.add('hidden');
      }
    }

    if (el.statusBadge && !el.statusBadge._nowJumpBound) {
      el.statusBadge._nowJumpBound = true;
      el.statusBadge.style.cursor = 'pointer';
      el.statusBadge.title = 'Jump calendar to live red line';
      el.statusBadge.addEventListener('click', () => {
        _focusTimelineFollowNow = true;
        const vp = el.focusTimelineLabels && el.focusTimelineLabels.querySelector('.hcal-scroll-viewport');
        const nowLine = vp && vp.querySelector('.hcal-now-line');
        if (!vp || !nowLine) return;
        const maxLeft = Math.max(0, vp.scrollWidth - vp.clientWidth);
        if (maxLeft <= 0) return;
        const nowX = nowLine.offsetLeft;
        const targetLeft = Math.max(0, Math.min(maxLeft, nowX - vp.clientWidth * 0.20));
        if (Math.abs(targetLeft - vp.scrollLeft) < 2) return;
        _hcalUserScrollingUntil = Date.now() + 1200;
        _focusTimelineSavedScrollLeft = targetLeft;
        try {
          localStorage.setItem('focuskeep_hcal_scroll_focus', JSON.stringify({ left: targetLeft, top: vp.scrollTop }));
        } catch (_) { }
        vp.scrollTo({ left: targetLeft, behavior: 'smooth' });
      });
    }

    wireTimelineHeightResizer(el.focusTimelineLabels);
    wireHorizontalCalendarCollapseToggle(el.focusTimelineLabels);
    wireHorizontalCalendarDragReorder(el.focusTimelineLabels);

    const hcalMainNoteBtn = el.focusTimelineLabels.querySelector('#hcalMainNoteBtn');
    if (hcalMainNoteBtn) {
      hcalMainNoteBtn.addEventListener('click', () => openMainNoteModal());
    }

    // Bind toolbar & interactive row clicks
    const toggleBtn = el.focusTimelineLabels.querySelector('#hcalToggleCompletedBtn');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', () => {
        state.focusHideCompleted = !state.focusHideCompleted;
        _lastFocusTimelineKey = '';
        updateFocusPaceUI(getCurrentElapsedMs());
      });
    }
    el.focusTimelineLabels.querySelectorAll('[data-hcal-zoom]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.focusCalZoom = btn.dataset.hcalZoom === '1h' ? '1h' : 'all';
        _lastFocusTimelineKey = '';
        updateFocusPaceUI(getCurrentElapsedMs());
      });
    });
    el.focusTimelineLabels.querySelectorAll('[data-undo-task-id]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const tid = btn.dataset.undoTaskId;
        const task = state.tasks.find((t) => t.id === tid);
        if (!task) return;
        reopenTask(task);
        showToast(`Reopened "${task.title}".`, '↺');
      });
    });
    el.focusTimelineLabels.querySelectorAll('[data-switch-task-id]').forEach((bar) => {
      bar.addEventListener('click', () => {
        const tid = bar.dataset.switchTaskId;
        const fromIdx = state.tasks.findIndex((t) => t.id === tid);
        const firstOpen = state.tasks.findIndex((t) => !t.completed);
        if (fromIdx >= 0 && firstOpen >= 0 && fromIdx !== firstOpen) {
          moveTask(fromIdx, firstOpen);
          _lastFocusTimelineKey = '';
          updateFocusTaskCard();
          showToast(`Switched to "${state.tasks[firstOpen].title}".`, '↕');
        }
      });
    });
  }

  function updateStep2PlanBar() {
    if (!el.taskPlanBar) return;
    const sched = computeTaskSchedule();
    const timerMs = Math.max(0, (state.totalSeconds || 0) * 1000);
    const hasAnyEst = sched.items.some((it) => it.estMs > 0);
    const hasAnyDue = sched.items.some((it) => it.dueMs !== null);
    if (sched.items.length === 0 || (!hasAnyEst && !hasAnyDue && timerMs <= 0)) {
      el.taskPlanBar.classList.add('hidden');
      updateStartTimerButtonLabel();
      return;
    }

    const totalEstMin = Math.round(sched.totalEstRemainingMs / 60000);
    const timerMin = Math.round(timerMs / 60000);
    const lateCount = sched.items.filter((it) => it.dueMs !== null && it.lateByMs > 60000).length;

    el.taskPlanBar.classList.remove('hidden', 'warn', 'danger');
    const parts = [];
    if (hasAnyEst) {
      parts.push(`Fixed: ${formatEstMinutes(totalEstMin)}`);
      if (timerMin > 0) {
        const diff = totalEstMin - timerMin;
        if (diff > 0) {
          parts.push(`Timer: ${formatEstMinutes(timerMin)} (${formatEstMinutes(diff)} over)`);
          el.taskPlanBar.classList.add('danger');
        } else if (diff === 0) {
          parts.push(`Timer: ${formatEstMinutes(timerMin)} (exact fit)`);
          el.taskPlanBar.classList.add('warn');
        } else if (sched.openCount > 0) {
          const flexMin = Math.round(sched.flexPerOpenMs / 60000);
          parts.push(`Open tasks: ~${formatEstMinutes(flexMin)} each inside ${formatEstMinutes(timerMin)} timer`);
        } else {
          parts.push(`Timer: ${formatEstMinutes(timerMin)} (${formatEstMinutes(-diff)} buffer)`);
        }
      }
    } else if (timerMin > 0 && sched.openCount > 0) {
      const taskWord = sched.openCount === 1 ? 'task' : 'tasks';
      if (hasAnyDue) {
        const dueCount = sched.items.filter((it) => it.dueMs !== null).length;
        parts.push(`${sched.items.length} ${sched.items.length === 1 ? 'task' : 'tasks'} · ${dueCount} deadline ${dueCount === 1 ? 'checkpoint' : 'checkpoints'} inside ${formatEstMinutes(timerMin)} timer`);
      } else {
        const flexMin = Math.round(sched.flexPerOpenMs / 60000);
        parts.push(
          sched.openCount === 1
            ? `1 task · ${formatEstMinutes(timerMin)} timer`
            : `${sched.openCount} ${taskWord} · ~${formatEstMinutes(flexMin)} each inside ${formatEstMinutes(timerMin)} timer`
        );
      }
    }
    if (lateCount > 0) {
      parts.push(`${lateCount} deadline ${lateCount === 1 ? 'conflict' : 'conflicts'}`);
      el.taskPlanBar.classList.add('danger');
    }

    el.taskPlanText.textContent = '';
    el.taskPlanText.classList.add('hidden');
    // ONLY show Extend Timer when planned tasks actually EXCEED the main timer!
    if (el.matchTimerToTasksBtn) {
      const exceeds = hasAnyEst && totalEstMin > timerMin;
      el.matchTimerToTasksBtn.classList.toggle('hidden', !exceeds);
      if (exceeds) {
        el.matchTimerToTasksBtn.textContent = `Extend Timer (+${formatEstMinutes(totalEstMin - timerMin)})`;
      }
      const topRow = el.taskPlanBar.querySelector('.task-plan-top-row');
      if (topRow) topRow.classList.toggle('hidden', !exceeds);
    }
    updateStartTimerButtonLabel();
    renderStep2Timeline(sched, timerMs);
  }

  function updateFocusPaceUI(elapsedMs) {
    if (!el.focusTaskTimeTracker || !el.focusPaceBanner) return;
    if (Array.isArray(state.parallelTaskIds) && state.parallelTaskIds.length >= 2) {
      renderParallelStrip();
    }
    const sched = computeTaskSchedule();
    renderFocusLiveTimeline(sched, elapsedMs);
    const activeItem = sched.items[0];
    const remTimerMs = Math.max(0, state.totalMs - elapsedMs);

    if (!activeItem) {
      el.focusTaskTimeTracker.classList.add('hidden');
      el.focusPaceBanner.classList.add('hidden');
      return;
    }

    // 1. Active Task Mini-Tracker (Spent vs Est + Due By)
    if (activeItem.estMs > 0 || activeItem.dueMs !== null) {
      el.focusTaskTimeTracker.classList.remove('hidden');
      if (activeItem.estMs > 0) {
        const spentMin = Math.floor(activeItem.spentMs / 60000);
        const estMin = activeItem.task.estMinutes;
        const pct = Math.min(100, Math.round((activeItem.spentMs / activeItem.estMs) * 100));
        const overMin = Math.floor((activeItem.spentMs - activeItem.estMs) / 60000);
        el.focusTaskSpentText.textContent =
          overMin > 0 ? `+${formatEstMinutes(overMin)} over (${formatEstMinutes(estMin)} est)` : `${formatEstMinutes(spentMin) || '0m'} / ${formatEstMinutes(estMin)}`;
        el.focusTaskTrackerFill.style.width = `${pct}%`;
        el.focusTaskTrackerFill.classList.remove('warn', 'over');
        if (activeItem.spentMs > activeItem.estMs) el.focusTaskTrackerFill.classList.add('over');
        else if (pct >= 80) el.focusTaskTrackerFill.classList.add('warn');
      } else {
        el.focusTaskSpentText.textContent = 'Clock deadline set';
        el.focusTaskTrackerFill.style.width = '0%';
      }

      if (activeItem.dueMs !== null) {
        const minsToDue = Math.round((activeItem.dueMs - Date.now()) / 60000);
        el.focusTaskDueText.textContent =
          minsToDue < 0
            ? `⚠️ Past ${formatDueByDisplay(activeItem.task.dueBy)} (${Math.abs(minsToDue)}m late)`
            : `🕒 By ${formatDueByDisplay(activeItem.task.dueBy)} (${formatEstMinutes(minsToDue) || '<1m'} left)`;
      } else {
        el.focusTaskDueText.textContent = '';
      }
    } else {
      el.focusTaskTimeTracker.classList.add('hidden');
    }

    // 2. Time-Sensitivity / Domino Banner (with 1-click mid-session recovery buttons)
    el.focusPaceBanner.classList.remove('hidden', 'ok', 'warn', 'danger');
    if (sched.dominoRisk) {
      const dt = sched.dominoRisk.task;
      el.focusPaceBanner.classList.add('danger');
      el.focusPaceBanner.innerHTML = `
        <span>⚠️ Domino alert: "<strong>${escapeHtml(dt.title)}</strong>" needs ${escapeHtml(formatEstMinutes(dt.estMinutes))} before ${escapeHtml(formatDueByDisplay(dt.dueBy))}!</span>
        <button type="button" class="pace-action-btn" data-pace-action="switch_task" data-task-id="${escapeHtml(dt.id)}">↕ Switch Now</button>
      `;
    } else if (activeItem.remEstMs > remTimerMs + 30000) {
      const shortMin = Math.ceil((activeItem.remEstMs - remTimerMs) / 60000);
      const timerLeftMin = Math.max(0, Math.floor(remTimerMs / 60000));
      el.focusPaceBanner.classList.add('danger');
      el.focusPaceBanner.innerHTML = `
        <span>⚠️ Time sensitive: Needs ${escapeHtml(formatEstMinutes(Math.ceil(activeItem.remEstMs / 60000)))}, only ${escapeHtml(formatEstMinutes(timerLeftMin) || '<1m')} left (-${escapeHtml(formatEstMinutes(shortMin))})</span>
        <button type="button" class="pace-action-btn" data-pace-action="extend_5m">+5m Timer</button>
      `;
    } else if (activeItem.dueMs !== null && activeItem.lateByMs > 60000) {
      el.focusPaceBanner.classList.add('danger');
      el.focusPaceBanner.textContent = `⚠️ Behind deadline: "${activeItem.task.title}" is projected ${formatEstMinutes(Math.ceil(activeItem.lateByMs / 60000))} past ${formatDueByDisplay(activeItem.task.dueBy)}`;
    } else if (sched.totalEstRemainingMs > remTimerMs + 60000) {
      const overMin = Math.ceil((sched.totalEstRemainingMs - remTimerMs) / 60000);
      el.focusPaceBanner.classList.add('warn');
      el.focusPaceBanner.innerHTML = `
        <span>⚡ Tight schedule: Remaining tasks exceed timer by ${escapeHtml(formatEstMinutes(overMin))}</span>
        <button type="button" class="pace-action-btn" data-pace-action="extend_5m">+5m Timer</button>
      `;
    } else if (sched.totalEstRemainingMs > 0) {
      const bufMin = Math.floor((remTimerMs - sched.totalEstRemainingMs) / 60000);
      if (bufMin <= 2) {
        el.focusPaceBanner.classList.add('warn');
        el.focusPaceBanner.textContent = '⚡ Tight pace: Exact fit — stay locked in';
      } else {
        el.focusPaceBanner.classList.add('ok');
        el.focusPaceBanner.textContent = `✓ On track · ${formatEstMinutes(bufMin)} buffer remaining`;
      }
    } else {
      el.focusPaceBanner.classList.add('hidden');
    }

    // Bind 1-click pace recovery buttons
    el.focusPaceBanner.querySelectorAll('.pace-action-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.dataset.paceAction;
        if (act === 'switch_task' && btn.dataset.taskId) {
          const fromIdx = state.tasks.findIndex((t) => t.id === btn.dataset.taskId);
          const firstOpen = state.tasks.findIndex((t) => !t.completed);
          if (fromIdx >= 0 && firstOpen >= 0 && fromIdx !== firstOpen) {
            moveTask(fromIdx, firstOpen);
            showToast(`Switched to "${state.tasks[firstOpen].title}".`, '↕');
          }
        } else if (act === 'extend_5m') {
          state.totalMs += 5 * 60000;
          state.totalSeconds = Math.round(state.totalMs / 1000);
          updateFocusPaceUI(getCurrentElapsedMs());
          showToast('Added 5 minutes to timer.', '⏱');
        }
      });
    });

    // 3. Upcoming Deadlines Mini-Strip (live buffer chips for next 3 gates)
    if (el.focusDeadlineStrip) {
      const gates = (sched.gates || []).slice(0, 3);
      if (!gates.length) {
        el.focusDeadlineStrip.classList.add('hidden');
        el.focusDeadlineStrip.innerHTML = '';
        state._deadlineChipState = {};
      } else {
        state._deadlineChipState = state._deadlineChipState || {};
        const canSpeakDeadlineUpdate =
          state.view === 'focus' &&
          state.status === 'running' &&
          !anyModalOpen() &&
          state.snoozedCount === 0;
        let spokenThisTick = false;

        const chipsHtml = gates
          .map((g) => {
            const dueStr = formatDueByDisplay(g.dueBy);
            let cls = 'ok';
            let statusTxt = '';
            const lateMin = g.isLate ? Math.max(1, Math.round(g.lateByMs / 60000)) : 0;
            const bufMin = !g.isLate ? Math.max(0, Math.round(g.bufferMs / 60000)) : 0;

            if (g.isLate) {
              cls = 'late';
              statusTxt = `⚠️ +${formatEstMinutes(lateMin)} late`;
            } else if (g.bufferMs <= 4 * 60000) {
              cls = 'tight';
              statusTxt = bufMin === 0 ? '⚡ Exact' : `⚡ ${formatEstMinutes(bufMin)} left`;
            } else {
              statusTxt = `✓ ${formatEstMinutes(bufMin)} buf`;
            }

            // Have Jerry speak meaningful updates to this deadline pill
            const prev = state._deadlineChipState[g.taskId];
            if (canSpeakDeadlineUpdate && !spokenThisTick) {
              let spokenMsg = '';
              if (!prev) {
                if (cls === 'late') {
                  spokenMsg = `Heads up, ${g.taskTitle} at ${dueStr} is projected ${formatEstMinutes(lateMin)} late.`;
                }
              } else if (prev.cls !== cls) {
                if (cls === 'late') {
                  spokenMsg = `Heads up, ${g.taskTitle} at ${dueStr} is now projected ${formatEstMinutes(lateMin)} late.`;
                } else if (cls === 'tight') {
                  spokenMsg =
                    bufMin === 0
                      ? `Heads up, ${g.taskTitle} at ${dueStr} has no buffer left.`
                      : `Heads up, ${g.taskTitle} at ${dueStr} is now tight with ${formatEstMinutes(bufMin)} left.`;
                } else if (prev.cls === 'late') {
                  spokenMsg = `Good news, ${g.taskTitle} at ${dueStr} is back on track with ${formatEstMinutes(bufMin)} buffer.`;
                }
              } else if (cls === 'late' && Math.abs(lateMin - prev.lateMin) >= 5) {
                spokenMsg = `Update: ${g.taskTitle} at ${dueStr} is now ${formatEstMinutes(lateMin)} late.`;
              }

              if (spokenMsg) {
                spokenThisTick = true;
                announce(spokenMsg, { icon: cls === 'late' ? '⚠️' : '🚩', maxDelayMs: 4000 });
              }
            }

            state._deadlineChipState[g.taskId] = { cls, lateMin, bufMin };
            return `<span class="focus-due-chip ${cls}" title="${escapeHtml(g.taskTitle)} · Due ${escapeHtml(dueStr)}">🚩 ${escapeHtml(dueStr)} · ${escapeHtml(g.taskTitle)} <strong>${escapeHtml(statusTxt)}</strong></span>`;
          })
          .join('');
        const isExpanded = localStorage.getItem('focusKeep_deadlinesExpanded') === '1';
        const lateCount = gates.filter((g) => g.isLate).length;
        const countLabel = `${gates.length} ${gates.length === 1 ? 'Checkpoint' : 'Checkpoints'}`;
        const statusSummary = lateCount > 0 ? `<span class="focus-dl-late-badge">${lateCount} late</span>` : '';
        const chevronSvg = '<svg class="mono-icon focus-dl-chevron" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>';

        el.focusDeadlineStrip.innerHTML = `
          <div class="focus-dl-group ${isExpanded ? 'is-expanded' : ''}">
            <button type="button" class="focus-dl-toggle" data-focus-dl-toggle aria-expanded="${isExpanded}">
              ${chevronSvg}
              <span>${countLabel}</span>
              ${statusSummary}
            </button>
            <div class="focus-dl-list">${chipsHtml}</div>
          </div>
        `;
        el.focusDeadlineStrip.classList.remove('hidden');

        if (el.focusDeadlineStrip.dataset.dlToggleBound !== '1') {
          el.focusDeadlineStrip.dataset.dlToggleBound = '1';
          const toggleDeadlines = (btn) => {
            const grp = el.focusDeadlineStrip.querySelector('.focus-dl-group');
            if (!grp) return;
            const willExpand = !grp.classList.contains('is-expanded');
            localStorage.setItem('focusKeep_deadlinesExpanded', willExpand ? '1' : '0');
            grp.classList.toggle('is-expanded', willExpand);
            btn.setAttribute('aria-expanded', willExpand ? 'true' : 'false');
          };
          el.focusDeadlineStrip.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            const btn = e.target.closest('[data-focus-dl-toggle]');
            if (!btn) return;
            e.preventDefault();
            toggleDeadlines(btn);
          });
          el.focusDeadlineStrip.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            const btn = e.target.closest('[data-focus-dl-toggle]');
            if (!btn) return;
            e.preventDefault();
            toggleDeadlines(btn);
          });
        }
      }
    }
  }

  // Rich natural-language template pools (10+ varied phrasings per category so Jerry never sounds robotic)
  function speakVaried(templates, vars, opts = {}) {
    const raw = pickReply(templates);
    const msg = raw.replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : ''));
    announce(msg, { maxDelayMs: 4000, ...opts });
  }

  const CLASH_DOMINO_TEMPLATES = [
    "Heads up, start {task} in {mins} to make {due}.",
    "Quick check: {task} needs to start in {mins} for {due}.",
    "Reminder, {task} is due at {due}, so start in {mins}.",
    "Waiting over {mins} on {task} will push it past {due}.",
    "Watch the clock, switch to {task} in {mins} for {due}.",
    "Friendly nudge, {mins} left before {task} misses {due}.",
    "To hit {due} comfortably, start {task} in about {mins}.",
    "Heads up, {task} needs to start in {mins} for {due}.",
    "Wrap up in {mins} so {task} finishes by {due}.",
    "Domino check: {task} needs to start in {mins} for {due}.",
  ];

  const RUNNING_LATE_TEMPLATES = [
    "You're {over} over on {task}, pushing {lateTask} past {due}.",
    "Heads up, {over} over on {task} delays {lateTask} past {due}.",
    "Pace alert: {task} is {over} over, so {lateTask} may miss {due}.",
    "Just so you know, {task} is {over} long and squeezes {lateTask} at {due}.",
    "Time check: {over} extra on {task} pushes {lateTask} past {due}.",
    "Gentle warning, {task} is {over} over and clashes with {lateTask} at {due}.",
    "{task} is {over} over plan, bumping {lateTask} past {due}.",
    "Watch out, {over} over on {task} delays {lateTask} past {due}.",
    "Quick update: {task} is {over} over, so {lateTask} is running late for {due}.",
    "Schedule clash: {task} is {over} over and cuts into {lateTask} before {due}.",
  ];

  const WRAP_UP_PACE_TEMPLATES = [
    "About {left} left on {task}, good time to wrap up.",
    "Final {left} on {task}, start tying up loose ends.",
    "Quick nudge: {left} left in your {task} block.",
    "Almost at your cap for {task}, {left} to go.",
    "Heads up, {left} left on {task} before the next step.",
    "Check-in: {left} left on {task} to stay on schedule.",
    "You've got {left} left on {task}, nice spot to finish up.",
    "Closing stretch on {task}, {left} remaining.",
    "Just a tap, {left} left for {task}.",
    "On pace for {task}, about {left} left before switching.",
  ];

  const TRAVEL_PREP_REGEX = /\b(leave|travel|commute|meeting|call|class|train|bus|flight|appointment|interview)\b/i;

  let _lastPaceTickAt = 0;
  function checkTaskPaceNudges(elapsedMs, modalBusy) {
    if (state.view !== 'focus' || state.status !== 'running') return;
    const now = Date.now();
    const dt = _lastPaceTickAt > 0 ? Math.min(1000, now - _lastPaceTickAt) : 250;
    _lastPaceTickAt = now;

    const active = getCurrentActiveTask();
    if (active && state.status === 'running') {
      if (!active.startedAt) {
        active.startedAt = active.spentMs > 0 ? Math.max(now - active.spentMs, now - elapsedMs) : now;
        saveTasks();
      }
      active.spentMs = (active.spentMs || 0) + dt;
      if (!window._lastSpentSaveAt || now - window._lastSpentSaveAt >= 5000) {
        window._lastSpentSaveAt = now;
        saveTasks();
      }
    }

    if (modalBusy || state.snoozedCount > 0) return;

    const sched = computeTaskSchedule();
    const activeItem = sched.items[0];
    const remTimerMs = Math.max(0, state.totalMs - elapsedMs);

    // 1a. 5-Minute "Must-Start-By" Domino Heads-Up (10+ varied templates)
    for (let i = 1; i < sched.items.length; i++) {
      const it = sched.items[i];
      if (it.mustStartByMs !== null && !it.task.notifiedDomino5m) {
        const msToStart = it.mustStartByMs - now;
        if (msToStart > 60000 && msToStart <= 5 * 60000) {
          it.task.notifiedDomino5m = true;
          speakVaried(CLASH_DOMINO_TEMPLATES, {
            task: it.task.title,
            mins: formatEstMinutes(Math.max(1, Math.round(msToStart / 60000))),
            due: formatDueByDisplay(it.task.dueBy),
          }, { icon: '⏳' });
          return;
        }
      }
    }

    // 1b. Exact "Switch Now" Domino nudge: later task's Must-Start-By time has arrived!
    if (sched.dominoRisk && !sched.dominoRisk.task.notifiedDomino) {
      const dtTask = sched.dominoRisk.task;
      dtTask.notifiedDomino = true;
      openCmdConfirmModal(
        'move_task',
        `Switch to "${dtTask.title}" now? (Needs ${formatEstMinutes(dtTask.estMinutes)} by ${formatDueByDisplay(dtTask.dueBy)})`,
        `Heads up, ${dtTask.title} needs ${formatEstMinutes(dtTask.estMinutes)} before ${formatDueByDisplay(dtTask.dueBy)}. Do you want to switch to it now?`,
        dtTask.id,
        { position: 'first', targetId: null }
      );
      return;
    }

    // 1c. Buffer Eroded to Zero Alert
    const zeroBufGate = (sched.gates || []).find((g) => !g.isLate && g.openCount === 0 && g.fixedMs > 0 && g.bufferMs <= 60000 && !state._notifiedZeroBuf?.[g.taskId]);
    if (zeroBufGate) {
      state._notifiedZeroBuf = state._notifiedZeroBuf || {};
      state._notifiedZeroBuf[zeroBufGate.taskId] = true;
      announce(
        `Your buffer before ${formatDueByDisplay(zeroBufGate.dueBy)} just hit zero, so any extra minute makes ${zeroBufGate.taskTitle} late.`,
        { icon: '⚡', maxDelayMs: 4000 }
      );
      return;
    }

    // 1d. Double-Deadline Bottleneck Warning (2 deadlines within 25m of each other)
    if ((sched.gates || []).length >= 2 && !state._notifiedDoubleDeadline) {
      const g1 = sched.gates[0];
      const g2 = sched.gates[1];
      if (g2.dueMs - g1.dueMs > 0 && g2.dueMs - g1.dueMs <= 25 * 60000 && g1.dueMs - now <= 45 * 60000) {
        state._notifiedDoubleDeadline = true;
        announce(
          `Heads up, you have two deadlines back-to-back at ${formatDueByDisplay(g1.dueBy)} and ${formatDueByDisplay(g2.dueBy)}.`,
          { icon: '🚩', maxDelayMs: 4000 }
        );
        return;
      }
    }

    // 1e. Travel / Prep / Meeting 10-Minute Lead-Time Reminder
    for (const it of sched.items) {
      if (it.dueMs !== null && TRAVEL_PREP_REGEX.test(it.task.title) && !it.task.notifiedTravelPrep) {
        const msToDue = it.dueMs - now;
        if (msToDue > 5 * 60000 && msToDue <= 10 * 60000) {
          it.task.notifiedTravelPrep = true;
          announce(
            `10 minutes until ${it.task.title} at ${formatDueByDisplay(it.task.dueBy)}, good time to wrap up.`,
            { icon: '🎒', maxDelayMs: 4000 }
          );
          return;
        }
      }
    }

    // 1f. Point-of-No-Return Alert (later fixed task won't fit in remaining timer in <= 3m)
    for (let i = 1; i < sched.items.length; i++) {
      const it = sched.items[i];
      if (it.estMs > 0 && !it.task.notifiedPointOfNoReturn) {
        const slackMs = remTimerMs - it.estMs;
        if (slackMs > 0 && slackMs <= 3 * 60000) {
          it.task.notifiedPointOfNoReturn = true;
          announce(
            `Point of no return: if you don't switch to ${it.task.title} in the next ${formatEstMinutes(Math.max(1, Math.round(slackMs / 60000)))}, it won't fit inside your remaining timer.`,
            { icon: '🚨', maxDelayMs: 4000 }
          );
          return;
        }
      }
    }

    if (!activeItem) return;
    const t = activeItem.task;

    // 2. Active task side-time > remaining timer
    if (activeItem.remEstMs > remTimerMs + 60000 && !t.notifiedBehindTimer) {
      t.notifiedBehindTimer = true;
      announce(
        `Heads up, ${t.title} is estimated at ${formatEstMinutes(t.estMinutes)}, and you have ${formatEstMinutes(Math.floor(remTimerMs / 60000))} left on the timer.`,
        { icon: '⚠️', maxDelayMs: 4000 }
      );
      return;
    }

    // 2a. Halfway-Through-Task Pace Check (for long 45m+ tasks)
    if (activeItem.estMs >= 45 * 60000 && activeItem.spentMs >= activeItem.estMs * 0.5 && activeItem.spentMs < activeItem.estMs * 0.75 && !t.notifiedTaskHalfway) {
      t.notifiedTaskHalfway = true;
      const leftMin = Math.max(1, Math.round((activeItem.estMs - activeItem.spentMs) / 60000));
      announce(
        `Halfway through ${t.title}, ${formatEstMinutes(leftMin)} left.`,
        { icon: '⏱', maxDelayMs: 4000 }
      );
      return;
    }

    // 2b. 80% Task Budget Check (10+ varied templates)
    if (activeItem.estMs >= 10 * 60000 && activeItem.spentMs >= activeItem.estMs * 0.8 && activeItem.spentMs < activeItem.estMs && !t.notifiedBudget80) {
      t.notifiedBudget80 = true;
      speakVaried(WRAP_UP_PACE_TEMPLATES, {
        task: t.title,
        left: formatEstMinutes(Math.max(1, Math.round((activeItem.estMs - activeItem.spentMs) / 60000))),
      }, { icon: '⏱' });
      return;
    }

    // 3. Active task hit its side-time estimate (Overtime) — ask and listen immediately for next step!
    if (activeItem.estMs > 0 && activeItem.spentMs >= activeItem.estMs && !t.notifiedOvertime) {
      t.notifiedOvertime = true;
      saveTasks();
      askClarifyAndListen(
        `overtime on ${t.title}`,
        `Time for ${t.title} is up. Do you want to mark it done, add 15 minutes to it, or move it after your next task?`
      );
      return;
    }

    // 3b. Overrun +5m Impact & Chain-Reaction Delay Warning (10+ varied templates)
    if (activeItem.estMs > 0 && activeItem.spentMs >= activeItem.estMs + 5 * 60000 && !t.notifiedOverrun5m) {
      t.notifiedOverrun5m = true;
      const lateGate = (sched.gates || []).find((g) => g.isLate);
      if (lateGate) {
        speakVaried(RUNNING_LATE_TEMPLATES, {
          over: '5 minutes',
          task: t.title,
          lateTask: lateGate.taskTitle,
          due: formatDueByDisplay(lateGate.dueBy),
        }, { icon: '⚠️' });
      } else {
        const nextGate = (sched.gates || [])[0];
        const bufStr = nextGate ? ` You still have ${formatEstMinutes(Math.max(0, Math.round(nextGate.bufferMs / 60000)))} of buffer before ${formatDueByDisplay(nextGate.dueBy)}.` : '';
        announce(`You're 5 minutes over on ${t.title}.${bufStr}`, { icon: '⏱', maxDelayMs: 4000 });
      }
      return;
    }

    // 3c. Rabbit-Hole Guard (+10m Overrun Escalation)
    if (activeItem.estMs > 0 && activeItem.spentMs >= activeItem.estMs + 10 * 60000 && !t.notifiedOverrun10m) {
      t.notifiedOverrun10m = true;
      announce(
        `You're now 10 minutes past your estimate on ${t.title}. Consider capping it at 5 more minutes or switching to your next task.`,
        { icon: '🛑', maxDelayMs: 4000 }
      );
      return;
    }

    // 3d. Silent Drift / Energy Check (35m+ straight on a flexible task while others wait)
    if (activeItem.isFlexible && sched.items.length > 1 && activeItem.spentMs >= 35 * 60000 && !t.notifiedFlexDrift) {
      t.notifiedFlexDrift = true;
      saveTasks();
      announce(
        `You've been on ${t.title} for 35 minutes with ${sched.items.length - 1} more tasks waiting — still making progress, or ready to switch?`,
        { icon: '💡', maxDelayMs: 4000 }
      );
      return;
    }

    // 3e. Micro-Sprint / Last-Task Push
    if (sched.items.length === 1 && activeItem.estMs > 0 && remTimerMs >= activeItem.remEstMs && !t.notifiedLastTaskPush && activeItem.spentMs < 15000) {
      t.notifiedLastTaskPush = true;
      announce(
        `Last task of the session — ${t.title} has ${formatEstMinutes(t.estMinutes)} and you've got ${formatEstMinutes(Math.floor(remTimerMs / 60000))} on the timer. Easy finish!`,
        { icon: '🏁', maxDelayMs: 4000 }
      );
      return;
    }

    // 4. Clock deadline countdowns: 15m, 5m, and Deadline Passed
    if (activeItem.dueMs !== null) {
      const msLeft = activeItem.dueMs - now;
      if (msLeft <= 0 && !t.notifiedDeadlinePassed) {
        t.notifiedDeadlinePassed = true;
        announce(
          `It's ${formatDueByDisplay(t.dueBy)} — your deadline for ${t.title} has arrived.`,
          { icon: '🚩', maxDelayMs: 4000 }
        );
        return;
      }
      if (msLeft > 0 && msLeft <= 5 * 60000 && !t.notifiedDeadline5m) {
        t.notifiedDeadline5m = true;
        announce(
          `5 minutes left until your ${formatDueByDisplay(t.dueBy)} deadline for ${t.title}.`,
          { icon: '🚩', maxDelayMs: 4000 }
        );
        return;
      }
      if (msLeft > 5 * 60000 && msLeft <= 15 * 60000 && !t.notifiedDeadlineSoon) {
        t.notifiedDeadlineSoon = true;
        saveTasks();
        announce(
          `Heads up, ${t.title} is due by ${formatDueByDisplay(t.dueBy)}, ${Math.max(1, Math.round(msLeft / 60000))} minutes from now.`,
          { icon: '🕒', maxDelayMs: 4000 }
        );
        return;
      }
    }

    // 5. Flexible task squeezed under 5m warning
    const squeezedFlex = sched.items.find((it) => it.isFlexible && it.allocatedMs < 5 * 60000 && !it.task.notifiedFlexSqueezed);
    if (squeezedFlex) {
      squeezedFlex.task.notifiedFlexSqueezed = true;
      saveTasks();
      announce(
        `Heads up, your flexible task ${squeezedFlex.task.title} is now down to under 5 minutes left.`,
        { icon: '⚡', maxDelayMs: 4000 }
      );
    }
  }

  function buildTaskRowElement(task, idx, totalCount, isLivePopover = false, precomputedSched = null) {
    const li = document.createElement('li');
    li.className = 'task-item';
    li.draggable = true;
    li.dataset.id = task.id;
    li.style.flexWrap = 'wrap';
    if (task.completed) li.classList.add('completed');

    const sched = precomputedSched || computeTaskSchedule();
    const schedItem = sched.items.find((it) => it.task.id === task.id);
    const isLate = Boolean(schedItem && schedItem.dueMs !== null && schedItem.lateByMs > 60000);

    if (!task.completed && schedItem) {
      li.classList.add(isLate ? 'role-conflict' : `role-${schedItem.role || 'flex'}`);
    }

    // Vertical Time-Rail (Start -> End + compact duration) shown cleanly on Step 2
    let timeRailHtml = '';
    if (!isLivePopover && !task.completed && schedItem && schedItem.projectedEndMs) {
      const startStr = formatTimeInZone(new Date(schedItem.projectedStartMs), state.timezone, false).replace(/\s*(AM|PM)$/i, '');
      const endStr = formatTimeInZone(new Date(schedItem.projectedEndMs), state.timezone, false);
      let railDurHtml = '';
      let railTip = `Projected window: ${startStr} – ${endStr}`;
      if (!task.estMinutes && schedItem.allocatedMs > 0) {
        const allocMin = Math.max(1, Math.round(schedItem.allocatedMs / 60000));
        const durTxt = schedItem.role === 'clock' ? formatEstMinutes(allocMin) : `~${formatEstMinutes(allocMin)}`;
        const durKind = schedItem.role === 'clock' ? 'Available window' : 'Flexible time';
        railDurHtml = `<svg class="rail-bracket" width="8" height="26" viewBox="0 0 8 26" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 2h2.5a1.5 1.5 0 0 1 1.5 1.5v19a1.5 1.5 0 0 1-1.5 1.5H1"/><line x1="5" y1="13" x2="7.5" y2="13"/></svg><span class="rail-dur-vertical">${escapeHtml(durTxt)}</span>`;
        railTip = `${durKind}: ${durTxt} (${startStr} – ${endStr})`;
      }
      timeRailHtml = `
        <div class="task-time-rail ${isLate ? 'late' : ''}" title="${escapeHtml(railTip)}">
          <div class="rail-times">
            <span class="rail-start">${escapeHtml(startStr)}</span>
            <span class="rail-line" aria-hidden="true"></span>
            <span class="rail-end">${escapeHtml(endStr)}</span>
          </div>
          ${railDurHtml}
        </div>
      `;
    }

    // Role-specific clear badges (monochrome SVG icons, no colored emojis)
    const iconStopwatch = '<svg class="mono-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2"/><path d="M9 2h6"/></svg>';
    const iconClock = '<svg class="mono-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>';
    const iconNote = '<svg class="mono-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>';
    const iconOr = '<svg class="mono-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/></svg>';
    const iconClose = '<svg class="mono-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';

    const badges = [];
    if (task.estMinutes) {
      badges.push(`<span class="task-time-pill est-pill" style="cursor:pointer" data-ui-tip="Click to edit duration">${iconStopwatch} ${formatEstMinutes(task.estMinutes)}</span>`);
    }

    if (!task.completed && schedItem && schedItem.mustStartByMs !== null) {
      const startByStr = formatTimeInZone(new Date(schedItem.mustStartByMs), state.timezone, false);
      badges.push(`<span class="task-time-pill start-by">Start by ${escapeHtml(startByStr)}</span>`);
    }

    if (task.dueBy) {
      const lateMin = isLate ? Math.max(1, Math.round(schedItem.lateByMs / 60000)) : 0;
      const dueStatus = task.completed ? '' : isLate ? ` · +${formatEstMinutes(lateMin)} late` : '';
      badges.push(
        `<span class="task-time-pill due ${isLate ? 'late' : ''}" style="cursor:pointer" data-ui-tip="Click to edit deadline">${iconClock} By ${formatDueByDisplay(task.dueBy, task.dueDate || null)}${dueStatus}</span>`
      );
    }

    if (task.skippedByOr) {
      li.classList.add('skipped-by-or');
      const otherSide = task.orSide === 'A' ? 'B' : 'A';
      badges.push(`<span class="task-time-pill skipped-tag">Skipped (did ${escapeHtml(task.orGroup)} · ${otherSide})</span>`);
    } else if (task.orGroup && task.orSide) {
      const partners = getOrPartners(task).map((p) => p.title).join(', ');
      badges.push(
        `<span class="task-time-pill or-tag" title="Alternative to: ${escapeHtml(partners)}">${escapeHtml(task.orGroup)} · ${escapeHtml(task.orSide)}</span>`
      );
    }

    const badgesHtml = badges.length > 0 ? `<div class="task-badges-row">${badges.join('')}</div>` : '';
    const trimmedDesc = (task.description || '').trim();

    const otherTasks = (state.tasks || []).filter((t) => t.id !== task.id && !t.completed);
    const currentPartnerIds = new Set(getOrPartners(task).map((p) => p.id));
    const showOrBtn = otherTasks.length > 0 || Boolean(task.orGroup);
    const orOptionsHtml = otherTasks.length
      ? otherTasks
        .map(
          (ot) =>
            `<label class="or-opt-item"><input type="checkbox" class="or-partner-cb" value="${escapeHtml(ot.id)}" ${currentPartnerIds.has(ot.id) ? 'checked' : ''} /><span>${escapeHtml(ot.title)}</span></label>`
        )
        .join('')
      : '<span class="or-opt-empty">Add another task first to link as an OR alternative.</span>';

    li.innerHTML = `
      <span class="task-drag-handle" title="Drag to reorder">⋮⋮</span>
      ${timeRailHtml}
      <span class="task-order-num">${task.skippedByOr ? '—' : idx + 1}</span>
      <input type="checkbox" class="task-checkbox" ${task.completed ? 'checked' : ''} ${task.skippedByOr ? 'disabled' : ''} aria-label="Mark task completed" />
      <div style="flex:1; min-width:0;">
        <textarea rows="1" class="task-title-input" aria-label="Task title" style="width:100%;"></textarea>
        ${badgesHtml}
      </div>
      <div class="task-actions">
        ${isLivePopover && !task.completed && task.isParallelRunner && task.id !== (getCurrentActiveTask()?.id) ? `<span class="meta-pill" style="background:#f3e8ff;color:#6b21a8;font-weight:700;font-size:10px;padding:2px 7px;border-radius:999px;">Parallel</span><button type="button" class="task-mini-btn unparallel-btn" title="Move back to queue" aria-label="Move back to queue">↩</button>` : ''}
        ${isLivePopover && !task.completed && !task.isParallelRunner && task.id !== (getCurrentActiveTask()?.id) ? `<button type="button" class="task-mini-btn do-now" title="Do this task now" aria-label="Do this task now">▶</button>` : ''}
        ${showOrBtn ? `<button type="button" class="task-mini-btn edit-or ${task.orGroup ? 'is-active' : ''}" title="Link as conditional OR alternative" aria-label="Link as OR alternative">${iconOr}</button>` : ''}
        <button type="button" class="task-mini-btn edit-note ${trimmedDesc ? 'has-note' : ''}" title="${trimmedDesc ? 'View or edit task note' : 'Add task note'}" aria-label="Task note">${iconNote}</button>
        <button type="button" class="task-mini-btn edit-time ${(task.estMinutes || task.dueBy) ? 'is-active' : ''}" title="Add or edit time / deadline" aria-label="Edit time or deadline">${iconStopwatch}</button>
        <button type="button" class="task-mini-btn delete" title="Delete task" aria-label="Delete task">${iconClose}</button>
      </div>
      <div class="task-inline-or-editor hidden">
        <div class="or-editor-title">If I do this, skip:</div>
        <div class="or-editor-list">${orOptionsHtml}</div>
        <div class="or-editor-actions">
          <button type="button" class="btn btn-primary btn-xs inline-or-save">Link</button>
          ${task.orGroup ? '<button type="button" class="btn btn-ghost btn-xs inline-or-clear">Unlink</button>' : ''}
          <button type="button" class="btn btn-ghost btn-xs inline-or-cancel">Cancel</button>
        </div>
      </div>
      <div class="task-inline-time-editor hidden">
        <label class="task-time-opt"><span>⏱ min</span><input type="number" min="1" max="600" class="task-opt-num inline-est-input" value="${task.estMinutes || ''}" placeholder="--" /></label>
        <button type="button" class="task-time-opt clock-picker-trigger inline-due-btn"><span>🕒 By</span><span class="clock-picker-value inline-due-display ${task.dueBy ? '' : 'is-placeholder'}">${task.dueBy ? formatDueByDisplay(task.dueBy) : 'Pick time'}</span></button>
        <input type="hidden" class="inline-due-input" value="${task.dueBy || ''}" />
        <button type="button" class="task-time-opt date-picker-trigger inline-due-date-btn" aria-label="Deadline date"><span class="inline-due-date-display">${formatEndDatePillLabel(task.dueDate || getLocalDateKey(new Date()))}</span></button>
        <input type="hidden" class="inline-due-date-input" value="${task.dueDate || ''}" />
        <button type="button" class="task-icon-btn inline-time-clear" data-ui-tip="Clear time & deadline" aria-label="Clear time and deadline">${iconClose}</button>
      </div>
    `;

    const titleInput = li.querySelector('.task-title-input');
    titleInput.value = task.title;
    const autoSizeTitle = () => {
      titleInput.style.height = 'auto';
      titleInput.style.height = `${titleInput.scrollHeight}px`;
    };
    requestAnimationFrame(autoSizeTitle);
    titleInput.addEventListener('input', autoSizeTitle);
    titleInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        titleInput.blur();
      }
    });

    const notePreviewBtn = li.querySelector('.task-note-preview');
    if (notePreviewBtn) {
      notePreviewBtn.addEventListener('click', () => openTaskNoteModal(task.id));
    }

    const editorEl = li.querySelector('.task-inline-time-editor');
    const orEditorEl = li.querySelector('.task-inline-or-editor');
    const editOrBtn = li.querySelector('.edit-or');
    if (editOrBtn && orEditorEl) {
      editOrBtn.addEventListener('click', () => {
        editorEl.classList.add('hidden');
        const willOpen = orEditorEl.classList.contains('hidden');
        orEditorEl.classList.toggle('hidden');
        if (willOpen) {
          requestAnimationFrame(() => orEditorEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
        }
      });
      const cancelOrBtn = li.querySelector('.inline-or-cancel');
      if (cancelOrBtn) cancelOrBtn.addEventListener('click', () => orEditorEl.classList.add('hidden'));
      const clearOrBtn = li.querySelector('.inline-or-clear');
      if (clearOrBtn) {
        clearOrBtn.addEventListener('click', () => {
          const grp = task.orGroup;
          const prevSide = task.orSide;
          task.orGroup = null;
          task.orSide = null;
          task.skippedByOr = false;
          if (grp) {
            state.tasks.forEach((t) => {
              if (t.orGroup === grp && t.orSide !== prevSide) {
                t.skippedByOr = false;
              }
            });
          }
          saveTasks();
          renderTasks();
          renderLiveTaskList();
          updateFocusTaskCard();
        });
      }
      const saveOrBtn = li.querySelector('.inline-or-save');
      if (saveOrBtn) {
        saveOrBtn.addEventListener('click', () => {
          const checkedIds = Array.from(li.querySelectorAll('.or-partner-cb:checked')).map((cb) => cb.value);
          if (!checkedIds.length) {
            task.orGroup = null;
            task.orSide = null;
            task.skippedByOr = false;
          } else {
            const groupName = task.orGroup || nextOrGroupName();
            const mySide = task.orSide || 'A';
            const otherSide = mySide === 'A' ? 'B' : 'A';
            task.orGroup = groupName;
            task.orSide = mySide;
            state.tasks.forEach((t) => {
              if (t.id !== task.id && t.orGroup === groupName && t.orSide === otherSide && !checkedIds.includes(t.id)) {
                t.orGroup = null;
                t.orSide = null;
                t.skippedByOr = false;
              }
            });
            checkedIds.forEach((pid) => {
              const partner = state.tasks.find((t) => t.id === pid);
              if (partner) {
                partner.orGroup = groupName;
                partner.orSide = otherSide;
              }
            });
          }
          saveTasks();
          renderTasks();
          renderLiveTaskList();
          updateFocusTaskCard();
        });
      }
    }
    const unparBtn = li.querySelector('.unparallel-btn');
    if (unparBtn) {
      unparBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        task.isParallelRunner = false;
        if (Array.isArray(state.parallelTaskIds)) {
          state.parallelTaskIds = state.parallelTaskIds.filter((id) => id !== task.id);
        }
        saveTasks();
        saveActiveSessionSnapshot();
        renderLiveTaskList();
        renderParallelStrip();
        _lastFocusTimelineKey = '';
        try { updateFocusPaceUI(getCurrentElapsedMs()); } catch (_) { }
      });
    }
    const doNowBtn = li.querySelector('.do-now');
    if (doNowBtn) {
      doNowBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        startParallelTask(task.id);
      });
    }
    li.querySelector('.edit-note').addEventListener('click', () => {
      openTaskNoteModal(task.id);
    });
    li.querySelector('.edit-time').addEventListener('click', () => {
      const willOpen = editorEl.classList.contains('hidden');
      editorEl.classList.toggle('hidden');
      if (willOpen) {
        requestAnimationFrame(() => editorEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
      }
    });

    const commitInlineTime = () => {
      const estVal = parseInt(li.querySelector('.inline-est-input').value, 10);
      const dueVal = (li.querySelector('.inline-due-input').value || '').trim();
      const dueDateEl = li.querySelector('.inline-due-date-input');
      const dueDateVal = dueDateEl ? (dueDateEl.value || '').trim() : '';
      if (dueVal && isDueByInPast(dueVal, dueDateVal || null)) {
        showToast(`Deadline ${formatDueByDisplay(dueVal, dueDateVal || null)} has already passed. Please choose a future time.`, '⚠️');
        li.querySelector('.inline-due-input').value = task.dueBy || '';
        const disp = li.querySelector('.inline-due-display');
        if (disp) {
          disp.textContent = task.dueBy ? formatDueByDisplay(task.dueBy) : 'Pick time';
          disp.classList.toggle('is-placeholder', !task.dueBy);
        }
        return false;
      }
      if (dueVal && isDueByAfterMainDeadline(dueVal, dueDateVal || null)) {
        showToast(`Deadline ${formatDueByDisplay(dueVal, dueDateVal || null)} cannot be after the main timer ends. Please choose an earlier time.`, '⚠️');
        li.querySelector('.inline-due-input').value = task.dueBy || '';
        const disp = li.querySelector('.inline-due-display');
        if (disp) {
          disp.textContent = task.dueBy ? formatDueByDisplay(task.dueBy) : 'Pick time';
          disp.classList.toggle('is-placeholder', !task.dueBy);
        }
        return false;
      }
      const newEst = estVal > 0 ? estVal : null;
      const newDue = dueVal || null;
      const newDueDate = newDue ? (dueDateVal || getLocalDateKey(new Date())) : null;
      if (task.estMinutes === newEst && (task.dueBy || null) === newDue && (task.dueDate || null) === newDueDate) {
        return true;
      }
      task.estMinutes = newEst;
      task.dueBy = newDue;
      task.dueDate = newDueDate;
      task.notifiedOvertime = false;
      task.notifiedBehindTimer = false;
      task.notifiedDeadlineSoon = false;
      task.notifiedDomino = false;
      saveTasks();
      saveActiveSessionSnapshot();
      renderTasks();
      renderLiveTaskList();
      renderParallelStrip();
      updateFocusTaskCard();
      return true;
    };
    editorEl._commitInlineTime = commitInlineTime;

    const inlineDueBtn = li.querySelector('.inline-due-btn');
    const inlineDueDateBtn = li.querySelector('.inline-due-date-btn');
    const inlineDueDateInput = li.querySelector('.inline-due-date-input');
    const inlineDueDateDisp = li.querySelector('.inline-due-date-display');
    if (inlineDueDateBtn && inlineDueDateInput) {
      inlineDueDateBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const curKey = inlineDueDateInput.value || getLocalDateKey(new Date());
        const mainEndMs = getMainDeadlineEpochMs();
        const maxKey = mainEndMs ? getLocalDateKey(new Date(mainEndMs)) : '';
        openDateCalendarPopover(inlineDueDateBtn, curKey, (pickedKey) => {
          const curDue = (li.querySelector('.inline-due-input').value || '').trim();
          if (curDue && isDueByInPast(curDue, pickedKey)) {
            showToast(`Deadline ${formatDueByDisplay(curDue, pickedKey)} is in the past. Please pick a valid date/time.`, '⚠️');
            return;
          }
          if (curDue && isDueByAfterMainDeadline(curDue, pickedKey)) {
            showToast(`Deadline ${formatDueByDisplay(curDue, pickedKey)} is after the main timer ends. Please pick an earlier date/time.`, '⚠️');
            return;
          }
          inlineDueDateInput.value = pickedKey;
          if (inlineDueDateDisp) inlineDueDateDisp.textContent = formatEndDatePillLabel(pickedKey);
          if (curDue) {
            commitInlineTime();
          }
        }, maxKey);
      });
    }
    const inlineDueInput = li.querySelector('.inline-due-input');
    if (inlineDueBtn && inlineDueInput && typeof window.__enhanceInlineClockField === 'function') {
      window.__enhanceInlineClockField(inlineDueBtn, inlineDueInput, 'SELECT DEADLINE', () => {
        commitInlineTime();
      });
    }

    const inlineEstInput = li.querySelector('.inline-est-input');
    if (inlineEstInput) {
      inlineEstInput.addEventListener('change', () => {
        commitInlineTime();
      });
    }

    // Direct click on deadline pill or duration pill -> expand editor, auto-scroll into view, and focus input
    const duePillEl = li.querySelector('.task-time-pill.due');
    if (duePillEl && editorEl) {
      duePillEl.addEventListener('click', (e) => {
        e.stopPropagation();
        editorEl.classList.remove('hidden');
        requestAnimationFrame(() => {
          editorEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          const hInput = editorEl.querySelector('.icf-h');
          if (hInput) {
            hInput.focus();
            hInput.select();
          }
        });
      });
    }
    const estPillEl = li.querySelector('.task-time-pill.est-pill');
    if (estPillEl && editorEl) {
      estPillEl.addEventListener('click', (e) => {
        e.stopPropagation();
        editorEl.classList.remove('hidden');
        requestAnimationFrame(() => {
          editorEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          if (inlineEstInput) {
            inlineEstInput.focus();
            inlineEstInput.select();
          }
        });
      });
    }

    li.querySelector('.inline-time-clear').addEventListener('click', () => {
      task.estMinutes = null;
      task.dueBy = null;
      saveTasks();
      saveActiveSessionSnapshot();
      renderTasks();
      renderLiveTaskList();
      renderParallelStrip();
      updateFocusTaskCard();
    });

    titleInput.addEventListener('change', () => {
      const trimmed = titleInput.value.trim();
      if (trimmed) {
        task.title = trimmed;
        saveTasks();
        updateFocusTaskCard();
      } else {
        titleInput.value = task.title;
      }
    });

    li.querySelector('.task-checkbox').addEventListener('change', (e) => {
      const nowDone = e.target.checked;
      if (nowDone) {
        markTaskCompleted(task, { announceResult: false });
      } else {
        reopenTask(task);
      }
      if (isLivePopover && nowDone && getRemainingTasks().length === 0 && state.status !== 'idle') {
        closeAllPopovers();
        openAllDoneChoiceModal();
      }
    });

    li.querySelector('.delete').addEventListener('click', () => {
      state.tasks = state.tasks.filter((t) => t.id !== task.id);
      saveTasks();
      saveActiveSessionSnapshot();
      renderTasks();
      renderLiveTaskList();
      renderParallelStrip();
      updateFocusTaskCard();
    });

    const commitDomDragOrder = (listEl) => {
      if (!listEl) return;
      const orderedIds = Array.from(listEl.querySelectorAll('.task-item'))
        .map((node) => node.dataset.id)
        .filter(Boolean);
      if (orderedIds.length !== state.tasks.length) return;
      const byId = new Map(state.tasks.map((t) => [t.id, t]));
      const nextTasks = orderedIds.map((id) => byId.get(id)).filter(Boolean);
      if (nextTasks.length === state.tasks.length) {
        state.tasks = nextTasks;
        saveTasks();
        renderTasks();
        renderLiveTaskList();
        updateFocusTaskCard();
      }
    };

    li.addEventListener('dragstart', (e) => {
      state.draggedTaskId = task.id;
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        try {
          e.dataTransfer.setData('text/plain', task.id);
        } catch (_) { }
      }
      // Delay placeholder class by 1 frame so browser captures the full card as the floating drag image
      requestAnimationFrame(() => {
        li.classList.add('dragging', 'drag-slot');
      });
    });

    li.addEventListener('dragend', () => {
      const parent = li.parentElement;
      const wasDragging = Boolean(state.draggedTaskId);
      state.draggedTaskId = null;
      li.classList.remove('dragging', 'drag-slot');
      if (wasDragging && parent) {
        commitDomDragOrder(parent);
      }
    });

    li.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      const parent = li.parentElement;
      if (!parent || !state.draggedTaskId || state.draggedTaskId === task.id) return;
      const draggingEl = parent.querySelector('.task-item.drag-slot');
      if (!draggingEl || draggingEl === li) return;
      const rect = li.getBoundingClientRect();
      const afterMid = e.clientY > rect.top + rect.height / 2;
      if (afterMid) {
        if (li.nextSibling !== draggingEl) {
          parent.insertBefore(draggingEl, li.nextSibling);
        }
      } else if (li.previousSibling !== draggingEl) {
        parent.insertBefore(draggingEl, li);
      }
    });

    li.addEventListener('drop', (e) => {
      e.preventDefault();
      const parent = li.parentElement;
      if (!state.draggedTaskId || !parent) return;
      state.draggedTaskId = null;
      const draggingEl = parent.querySelector('.task-item.drag-slot');
      if (draggingEl) draggingEl.classList.remove('dragging', 'drag-slot');
      commitDomDragOrder(parent);
    });

    return li;
  }

  function buildCompletedDropdownLi(completedEntries, isLivePopover, totalCount, sched) {
    const wrapperLi = document.createElement('li');
    wrapperLi.className = 'completed-tasks-dropdown-item';
    const details = document.createElement('details');
    details.className = 'completed-tasks-details';
    const isExpanded = isLivePopover ? Boolean(state.liveCompletedExpanded) : Boolean(state.step2CompletedExpanded);
    if (isExpanded) details.open = true;
    details.addEventListener('toggle', () => {
      if (isLivePopover) state.liveCompletedExpanded = details.open;
      else state.step2CompletedExpanded = details.open;
    });
    const summary = document.createElement('summary');
    summary.className = 'completed-tasks-summary';
    summary.innerHTML = `<span class="completed-chevron" aria-hidden="true">▸</span><span>Completed (${completedEntries.length})</span>`;
    const subUl = document.createElement('ul');
    subUl.className = 'task-list completed-tasks-sublist';
    completedEntries.forEach(({ task, origIdx }) => {
      subUl.appendChild(buildTaskRowElement(task, origIdx, totalCount, isLivePopover, sched));
    });
    details.appendChild(summary);
    details.appendChild(subUl);
    wrapperLi.appendChild(details);
    return wrapperLi;
  }

  function renderTasks() {
    el.taskList.innerHTML = '';
    const completedCount = state.tasks.filter((t) => t.completed).length;
    const totalCount = state.tasks.length;
    el.taskCountMeta.textContent = `${totalCount} ${totalCount === 1 ? 'task' : 'tasks'}, ${completedCount} completed. Drag to reorder.`;
    el.emptyTasksState.classList.toggle('hidden', totalCount > 0);
    el.clearCompletedBtn.classList.toggle('hidden', completedCount === 0);

    const sched = computeTaskSchedule();
    const gatesByTaskId = new Map((sched.gates || []).map((g) => [g.taskId, g]));

    const completedEntries = [];
    state.tasks.forEach((task, idx) => {
      if (task.completed) {
        completedEntries.push({ task, origIdx: idx });
        return;
      }
      el.taskList.appendChild(buildTaskRowElement(task, idx, totalCount, false, sched));
      const gate = gatesByTaskId.get(task.id);
      if (gate) {
        const divider = document.createElement('li');
        divider.className = `checkpoint-divider ${gate.isLate ? 'late' : 'ok'}`;
        divider.setAttribute('aria-hidden', 'true');
        const dueStr = formatDueByDisplay(gate.dueBy);
        const statusTxt = gate.isLate
          ? `Over by ${formatEstMinutes(Math.max(1, Math.round(gate.lateByMs / 60000)))}`
          : 'On time ✓';
        divider.innerHTML = `<span class="checkpoint-line"></span><span class="checkpoint-pill"><svg class="mono-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg> ${escapeHtml(dueStr)} Checkpoint · ${escapeHtml(statusTxt)}</span><span class="checkpoint-line"></span>`;
        el.taskList.appendChild(divider);
      }
    });
    if (completedEntries.length > 0) {
      el.taskList.appendChild(buildCompletedDropdownLi(completedEntries, false, totalCount, sched));
    }

    updateFocusTaskCard();
    updateStep2PlanBar();
    if (state.view === 'step2') {
      prefetchSpeech(buildStartMessage());
    }
  }

  function renderLiveTaskList() {
    el.liveTaskList.innerHTML = '';
    const parSec = document.getElementById('liveParallelSection');
    const parList = document.getElementById('liveParallelList');
    const parallelTasks = state.tasks.filter((t) => t.isParallelRunner && !t.completed);
    const seqTasks = state.tasks.filter((t) => !(t.isParallelRunner && !t.completed));

    if (parSec && parList) {
      parList.innerHTML = '';
      if (parallelTasks.length > 0) {
        parSec.classList.remove('hidden');
        parallelTasks.forEach((task) => {
          const origIdx = state.tasks.indexOf(task);
          parList.appendChild(buildTaskRowElement(task, origIdx, state.tasks.length, true));
        });
      } else {
        parSec.classList.add('hidden');
      }
    }

    const remCount = getRemainingTasks().length;
    const totalCount = state.tasks.length;
    el.liveTasksSummary.textContent = `${remCount} remaining of ${totalCount}`;
    el.liveEmptyTasksState.classList.toggle('hidden', totalCount > 0);

    const completedSeqEntries = [];
    seqTasks.forEach((task) => {
      const origIdx = state.tasks.indexOf(task);
      if (task.completed) {
        completedSeqEntries.push({ task, origIdx });
        return;
      }
      el.liveTaskList.appendChild(buildTaskRowElement(task, origIdx, totalCount, true));
    });
    if (completedSeqEntries.length > 0) {
      el.liveTaskList.appendChild(buildCompletedDropdownLi(completedSeqEntries, true, totalCount, null));
    }
    if (state.status !== 'idle') {
      try { updateFocusPaceUI(getCurrentElapsedMs()); } catch (_) { }
    }
  }

  function moveTask(fromIdx, toIdx) {
    if (toIdx < 0 || toIdx >= state.tasks.length) return;
    const srcTask = state.tasks[fromIdx];
    if (srcTask && srcTask.isParallelRunner) {
      srcTask.isParallelRunner = false;
      if (Array.isArray(state.parallelTaskIds)) {
        state.parallelTaskIds = state.parallelTaskIds.filter((id) => id !== srcTask.id);
      }
    }
    if (toIdx === 0 && fromIdx > 0 && state.status !== 'idle' && srcTask && !srcTask.completed) {
      switchToTaskNow(srcTask.id);
      return;
    }
    const [moved] = state.tasks.splice(fromIdx, 1);
    state.tasks.splice(toIdx, 0, moved);
    saveTasks();
    renderTasks();
    renderLiveTaskList();
    renderParallelStrip();
  }

  function addTask(title, estMinutes = null, dueBy = null, description = '', dueDate = null) {
    const clean = title.trim();
    if (!clean) return false;
    const resolvedDueDate = dueBy ? (dueDate || getLocalDateKey(new Date())) : null;
    if (dueBy && isDueByInPast(dueBy, resolvedDueDate)) {
      showToast(`Deadline ${formatDueByDisplay(dueBy, resolvedDueDate)} has already passed. Please choose a future time.`, '⚠️');
      return false;
    }
    if (dueBy && isDueByAfterMainDeadline(dueBy, resolvedDueDate)) {
      showToast(`Deadline ${formatDueByDisplay(dueBy, resolvedDueDate)} cannot be after the main timer ends.`, '⚠️');
      return false;
    }
    // Reverse Imaging flow: newly added tasks go at the top (working backwards from the end goal)
    state.tasks.unshift({
      id: `task_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      title: clean,
      description: (description || '').trim(),
      completed: false,
      estMinutes: estMinutes > 0 ? Math.round(estMinutes) : null,
      dueBy: dueBy || null,
      dueDate: resolvedDueDate,
      spentMs: 0,
    });
    saveTasks();
    try { renderTasks(); } catch (_) { }
    try { renderLiveTaskList(); } catch (_) { }
    return true;
  }

  function findTaskBySpokenName(query, { includeCompleted = false } = {}) {
    const q = String(query || '').toLowerCase().replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!q) return null;
    const pool = includeCompleted ? state.tasks : state.tasks.filter((t) => !t.completed);
    let exact = pool.find((t) => t.title.toLowerCase().trim() === q);
    if (exact) return exact;
    let sub = pool.find((t) => t.title.toLowerCase().includes(q) || q.includes(t.title.toLowerCase()));
    if (sub) return sub;
    const qWords = q.split(' ').filter((w) => w.length > 2);
    if (!qWords.length) return null;
    let best = null;
    let bestScore = 0;
    for (const t of pool) {
      const tw = t.title.toLowerCase();
      const score = qWords.reduce((s, w) => s + (tw.includes(w) ? 1 : 0), 0);
      if (score > bestScore) {
        bestScore = score;
        best = t;
      }
    }
    return bestScore > 0 ? best : null;
  }

  // Duplicate completeTaskById removed; handled by unified markTaskCompleted / completeTaskById above.

  function switchToTaskNow(taskId) {
    const targetIdx = state.tasks.findIndex((x) => x.id === taskId && !x.completed);
    if (targetIdx < 0) return false;
    const targetTask = state.tasks[targetIdx];
    const activeTask = getCurrentActiveTask();
    const now = Date.now();
    if (activeTask && activeTask.id === targetTask.id) return true;

    if (activeTask) {
      if (!Array.isArray(activeTask.workSpans)) activeTask.workSpans = [];
      const spanStart = activeTask.startedAtEpochMs || state.sessionOriginEpochMs || now;
      if (now > spanStart) {
        activeTask.spentMs = (activeTask.spentMs || 0) + (now - spanStart);
      }
      if (now > spanStart + 5000) {
        activeTask.workSpans.push({ start: spanStart, end: now });
      }
      activeTask.startedAtEpochMs = null;
    }

    const [moved] = state.tasks.splice(targetIdx, 1);
    const activeIdxAfter = activeTask ? state.tasks.findIndex((x) => x.id === activeTask.id) : 0;
    const insertIdx = activeIdxAfter >= 0 ? activeIdxAfter : 0;
    moved.startedAtEpochMs = now;
    moved.isDetour = true;
    moved.isParallelRunner = false;
    state.tasks.splice(insertIdx, 0, moved);
    if (Array.isArray(state.parallelTaskIds)) {
      state.parallelTaskIds = state.parallelTaskIds.filter((id) => id !== moved.id);
    }
    state.announcementTaskId = moved.id;

    saveTasks();
    saveActiveSessionSnapshot();
    renderTasks();
    renderLiveTaskList();
    renderParallelStrip();
    updateFocusTaskCard();
    syncPipMiniTimer();
    _lastFocusTimelineKey = '';
    try { updateFocusPaceUI(getCurrentElapsedMs()); } catch (_) { }
    return true;
  }

  function insertTaskAndDoNow(title, estMinutes = null) {
    const clean = String(title || '').trim();
    if (!clean) return null;
    const newTask = {
      id: `task_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      title: clean,
      description: '',
      completed: false,
      estMinutes: estMinutes > 0 ? Math.round(estMinutes) : null,
      dueBy: null,
      spentMs: 0,
      isDetour: true,
    };
    state.tasks.push(newTask);
    switchToTaskNow(newTask.id);
    return newTask;
  }

  function getParallelTasks() {
    if (!Array.isArray(state.parallelTaskIds) || !state.parallelTaskIds.length) return [];
    const active = getCurrentActiveTask();
    const ids = new Set(state.parallelTaskIds);
    if (active) ids.add(active.id);
    return state.tasks.filter((t) => ids.has(t.id));
  }

  function startParallelTask(taskId) {
    const t = state.tasks.find((x) => x.id === taskId && !x.completed);
    if (!t) return false;
    const active = getCurrentActiveTask();
    if (!Array.isArray(state.parallelTaskIds)) state.parallelTaskIds = [];
    if (active && !state.parallelTaskIds.includes(active.id)) {
      state.parallelTaskIds.push(active.id);
    }
    if (!state.parallelTaskIds.includes(t.id)) {
      state.parallelTaskIds.push(t.id);
    }
    const nowMs = (state.status === 'paused' && state.pausedAtEpochMs > 0)
      ? state.pausedAtEpochMs
      : Date.now();
    t.startedAtEpochMs = nowMs;
    t.startedAtElapsedMs = getCurrentElapsedMs();
    if (!active || t.id !== active.id) {
      t.isParallelRunner = true;
    }
    if (!state.announcementTaskId && active) {
      state.announcementTaskId = active.id;
    }
    saveTasks();
    saveActiveSessionSnapshot();
    renderLiveTaskList();
    renderParallelStrip();
    updateFocusTaskCard();
    _lastFocusTimelineKey = '';
    try { updateFocusPaceUI(getCurrentElapsedMs()); } catch (_) { }
    return true;
  }

  function setAnnouncementTask(taskId) {
    const t = state.tasks.find((x) => x.id === taskId && !x.completed);
    if (!t) return false;
    state.announcementTaskId = t.id;
    saveActiveSessionSnapshot();
    renderParallelStrip();
    updateFocusTaskCard();
    syncPipMiniTimer();
    announce(`Switched announcements to ${t.title}.`, { interrupt: true, icon: '🔊' });
    return true;
  }

  function renderParallelStrip() {
    const strip = document.getElementById('parallelTasksStrip');
    if (!strip) return;
    const list = getParallelTasks();
    const active = getCurrentActiveTask();
    const hasTimedParallel = list.some((t) => !t.completed && t.estMinutes > 0 && (!active || t.id !== active.id));
    if (list.length < 2 || !hasTimedParallel || state.status === 'idle') {
      strip.classList.add('hidden');
      strip.innerHTML = '';
      return;
    }
    const activeList = list.filter((t) => !t.completed);
    if (activeList.length <= 1) {
      strip.classList.add('hidden');
      strip.innerHTML = '';
      strip.dataset.renderKey = '';
      return;
    }
    const annId = state.announcementTaskId || (active && active.id);
    strip.classList.remove('hidden');
    const itemsData = activeList.map((t) => {
      const isAnn = t.id === annId && !t.completed;
      const mins = t.startedAtEpochMs ? Math.max(0, Math.round((Date.now() - t.startedAtEpochMs) / 60000)) : 0;
      return { id: t.id, title: t.title, completed: Boolean(t.completed), isAnn, estMinutes: t.estMinutes || 0, mins };
    });
    const renderKey = JSON.stringify(itemsData);
    if (strip.dataset.renderKey === renderKey) return;
    strip.dataset.renderKey = renderKey;
    strip.innerHTML = itemsData.map((t) => {
      const doneCls = t.completed ? ' is-done' : '';
      const annCls = t.isAnn ? ' is-ann' : '';
      const icon = t.isAnn ? '🔊 ' : '';
      return `<button type="button" class="parallel-pill${annCls}${doneCls}" data-parallel-id="${escapeHtml(t.id)}" title="${t.isAnn ? 'Receiving announcements' : 'Click to switch announcements to this task'}">${icon}${escapeHtml(t.title)}</button>`;
    }).join('');
    strip.querySelectorAll('[data-parallel-id]').forEach((btn) => {
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const id = btn.getAttribute('data-parallel-id');
        if (id) setAnnouncementTask(id);
      });
    });
  }

  let activeNoteTaskId = null;

  const MAIN_NOTE_STORAGE_KEY = 'focuskeep_main_note_v1';

  function loadMainNote() {
    try {
      const raw = JSON.parse(localStorage.getItem(MAIN_NOTE_STORAGE_KEY) || '{}');
      return {
        title: typeof raw.title === 'string' && raw.title.trim() ? raw.title : 'Main Notes',
        body: typeof raw.body === 'string' ? raw.body : '',
        editedAt: typeof raw.editedAt === 'number' ? raw.editedAt : null,
      };
    } catch (_) {
      return { title: 'Main Notes', body: '', editedAt: null };
    }
  }

  function saveMainNote(noteObj) {
    try {
      localStorage.setItem(MAIN_NOTE_STORAGE_KEY, JSON.stringify(noteObj));
    } catch (_) { }
  }

  function formatKeepEditedTime(ts) {
    if (!ts) return '';
    try {
      const d = new Date(ts);
      const mon = d.toLocaleString('en-US', { month: 'short' });
      return `Edited ${mon} ${d.getDate()}`;
    } catch (_) {
      return '';
    }
  }

  function openMainNoteModal() {
    const modal = document.getElementById('taskNoteModal');
    const titleEl = document.getElementById('taskNoteModalTaskTitle');
    const titleInput = document.getElementById('taskNoteModalTitleInput');
    const textareaEl = document.getElementById('taskNoteModalTextarea');
    const editedEl = document.getElementById('taskNoteEditedLabel');
    const hintEl = document.getElementById('taskNoteTypeHint');
    if (!modal || !textareaEl) return;

    const data = loadMainNote();
    activeNoteTaskId = '__MAIN_NOTE__';
    if (titleEl) titleEl.classList.add('hidden');
    if (titleInput) {
      titleInput.classList.remove('hidden');
      titleInput.value = data.title || 'Main Notes';
    }
    textareaEl.value = data.body || '';
    textareaEl.placeholder = 'Jot down anything that comes to mind while working...';
    if (editedEl) editedEl.textContent = formatKeepEditedTime(data.editedAt);
    modal.classList.remove('hidden');
    requestAnimationFrame(() => {
      textareaEl.focus();
      textareaEl.setSelectionRange(textareaEl.value.length, textareaEl.value.length);
    });
  }

  function openTaskNoteModal(taskId) {
    const task = state.tasks.find((t) => t.id === taskId);
    const modal = document.getElementById('taskNoteModal');
    const titleEl = document.getElementById('taskNoteModalTaskTitle');
    const titleInput = document.getElementById('taskNoteModalTitleInput');
    const textareaEl = document.getElementById('taskNoteModalTextarea');
    const editedEl = document.getElementById('taskNoteEditedLabel');
    const hintEl = document.getElementById('taskNoteTypeHint');
    if (!task || !modal || !titleEl || !textareaEl) return;

    activeNoteTaskId = task.id;
    titleEl.classList.add('hidden');
    if (titleInput) {
      titleInput.classList.remove('hidden');
      titleInput.value = task.title || '';
    }
    textareaEl.value = task.description || '';
    textareaEl.placeholder = 'Take a note for this task...';
    if (editedEl) editedEl.textContent = formatKeepEditedTime(task.noteEditedAt || null);
    modal.classList.remove('hidden');
    requestAnimationFrame(() => {
      textareaEl.focus();
      textareaEl.setSelectionRange(textareaEl.value.length, textareaEl.value.length);
    });
  }

  function persistActiveTaskNote() {
    if (!activeNoteTaskId) return;
    const textareaEl = document.getElementById('taskNoteModalTextarea');
    const titleInput = document.getElementById('taskNoteModalTitleInput');
    const editedEl = document.getElementById('taskNoteEditedLabel');
    if (!textareaEl) return;

    if (activeNoteTaskId === '__MAIN_NOTE__') {
      const prev = loadMainNote();
      const nextTitle = titleInput ? (titleInput.value.trim() || 'Main Notes') : prev.title;
      const nextBody = textareaEl.value;
      if (prev.title !== nextTitle || prev.body !== nextBody) {
        const nowTs = Date.now();
        saveMainNote({ title: nextTitle, body: nextBody, editedAt: nowTs });
        if (editedEl) editedEl.textContent = formatKeepEditedTime(nowTs);
        const btn = document.getElementById('hcalMainNoteBtn');
        if (btn) btn.classList.toggle('has-note', Boolean(nextBody.trim()));
      }
      return;
    }

    const task = state.tasks.find((t) => t.id === activeNoteTaskId);
    if (task) {
      const nextTitle = titleInput ? (titleInput.value.trim() || task.title) : task.title;
      const nextVal = textareaEl.value.trim();
      if ((task.description || '') !== nextVal || task.title !== nextTitle) {
        task.title = nextTitle;
        task.description = nextVal;
        task.noteEditedAt = Date.now();
        if (editedEl) editedEl.textContent = formatKeepEditedTime(task.noteEditedAt);
        saveTasks();
        renderTasks();
        renderLiveTaskList();
        updateFocusTaskCard();
        syncPipMiniTimer();
      }
    }
  }

  function closeTaskNoteModal() {
    persistActiveTaskNote();
    const modal = document.getElementById('taskNoteModal');
    if (modal) modal.classList.add('hidden');
    activeNoteTaskId = null;
  }

  function updateFocusTaskCard() {
    const active = getCurrentActiveTask();
    const next = getNextTaskAfterCurrent();
    const total = state.tasks.length;
    const done = state.tasks.filter((t) => t.completed).length;

    if (active) {
      el.activeTaskBanner.classList.remove('hidden');
      el.completeCurrentTaskCheckbox.classList.remove('hidden');
      el.completeCurrentTaskCheckbox.checked = false;
      el.activeTaskName.textContent = active.title;
      el.focusTaskProgress.textContent = `Task ${done + 1} of ${total}`;
      if (el.activeTaskNoteBtn) {
        const rawNote = (active.description || '').trim();
        const hasNote = Boolean(rawNote);
        el.activeTaskNoteBtn.classList.remove('hidden');
        el.activeTaskNoteBtn.classList.toggle('has-note', hasNote);
        const lbl = el.activeTaskNoteBtn.querySelector('.focus-note-label');
        if (lbl) {
          if (hasNote) {
            const words = rawNote.split(/\s+/).filter(Boolean);
            lbl.textContent = words.length > 5 ? `${words.slice(0, 5).join(' ')}...` : words.join(' ');
          } else {
            lbl.textContent = 'Add note...';
          }
        }
        el.activeTaskNoteBtn.title = hasNote ? 'Click to view or edit full note' : 'Add a note for this task';
      }
      if (next) {
        el.focusNextTaskLine.textContent = `Up next: ${next.title}`;
        el.focusNextTaskLine.classList.remove('hidden');
      } else {
        el.focusNextTaskLine.classList.add('hidden');
      }
    } else if (total > 0) {
      el.activeTaskBanner.classList.remove('hidden');
      el.completeCurrentTaskCheckbox.classList.add('hidden');
      el.activeTaskName.textContent = 'All tasks completed!';
      el.focusTaskProgress.textContent = `${done} of ${total} completed`;
      if (el.activeTaskNoteBtn) el.activeTaskNoteBtn.classList.add('hidden');
      el.focusNextTaskLine.classList.add('hidden');
    } else {
      el.activeTaskBanner.classList.add('hidden');
    }
    updateFocusPaceUI(getCurrentElapsedMs());
  }

  // =========================================================================
  // Core Timer Engine (Zero-Drift Wall Clock + Snooze + Sequential Cues)
  // =========================================================================
  function getCurrentElapsedMs() {
    if (state.status === 'running') {
      return state.elapsedBeforePauseMs + (Date.now() - state.runStartEpochMs);
    }
    return state.elapsedBeforePauseMs;
  }

  function validateAndSaveStep1({ requireAnnouncements = true } = {}) {
    const totalSec = getHmsSeconds(el.totalHoursInput, el.totalMinutesInput, el.totalSecondsInput);
    const timeIntSec = getHmsSeconds(el.timeIntHoursInput, el.timeIntMinutesInput, el.timeIntSecondsInput);

    if (totalSec <= 0) {
      showToast('Please set a total timer duration greater than 0.', '⚠️');
      return false;
    }
    if (requireAnnouncements && timeIntSec <= 0) {
      showToast('Please set a time update interval greater than 0.', '⚠️');
      return false;
    }
    if (timeIntSec > 0 && timeIntSec >= totalSec) {
      showToast('The time update interval must be shorter than the total timer duration.', '⚠️');
      return false;
    }

    state.totalSeconds = totalSec;
    state.timeIntervalSeconds = timeIntSec;
    state.announceMode = el.announceModeSelect.value;
    state.milestoneCues = el.milestoneCuesToggle.checked;

    setHmsInputs(el.totalHoursInput, el.totalMinutesInput, el.totalSecondsInput, totalSec);
    setHmsInputs(el.timeIntHoursInput, el.timeIntMinutesInput, el.timeIntSecondsInput, timeIntSec);

    saveSettings();
    return true;
  }

  function startTimer() {
    // If user pinned a clock deadline ("Or End At"), lock totalMs to the exact remaining time until that fixed clock time!
    if (state.pinnedEndEpochMs > 0) {
      const remSec = Math.round((state.pinnedEndEpochMs - Date.now()) / 1000);
      if (remSec < 5) {
        showToast('Your selected clock end time has already passed. Please pick a new time.', '⚠️');
        setView('step1');
        return;
      }
      state.totalSeconds = remSec;
    }
    const pastDueTask = (state.tasks || []).find((t) => !t.completed && t.dueBy && isDueByInPast(t.dueBy));
    if (pastDueTask) {
      showToast(
        `Task "${pastDueTask.title}" has a deadline (${formatDueByDisplay(pastDueTask.dueBy)}) that already passed. Update or clear it first.`,
        '⚠️'
      );
      return;
    }
    const afterMainTask = (state.tasks || []).find((t) => !t.completed && t.dueBy && isDueByAfterMainDeadline(t.dueBy));
    if (afterMainTask) {
      showToast(
        `Task "${afterMainTask.title}" has a deadline (${formatDueByDisplay(afterMainTask.dueBy)}) after the main deadline (${formatMainDeadlineDisplay()}). Update or clear it first.`,
        '⚠️'
      );
      return;
    }
    state.carriedOverMessage = '';
    state.totalMs = state.totalSeconds * 1000;
    state.elapsedBeforePauseMs = 0;
    state.runStartEpochMs = Date.now();
    state.sessionOriginEpochMs = state.runStartEpochMs;
    state.pausedAtEpochMs = 0;
    if (state.pauseTickerHandle) {
      clearInterval(state.pauseTickerHandle);
      state.pauseTickerHandle = null;
    }
    (state.tasks || []).forEach((t) => {
      if (t.pauseSpans) delete t.pauseSpans;
      if (!t.completed) {
        t.startedAtEpochMs = null;
        t.startedAtElapsedMs = null;
        t.completedAt = null;
        t.completedAtEpochMs = null;
        t.completedAtElapsedMs = null;
      }
    });
    const firstActiveTask = getCurrentActiveTask();
    if (firstActiveTask) {
      firstActiveTask.startedAtEpochMs = state.sessionOriginEpochMs;
      firstActiveTask.startedAtElapsedMs = 0;
    }
    state.nextTimeAnnounceMs = computeNextAlignedAnnounceMs(0);
    state.halfwayAnnounced = false;
    state.finalMinuteAnnounced = false;
    state.snoozedCount = 0;
    state.status = 'running';
    saveActiveSessionSnapshot();

    if (!state.voiceMode) {
      requestNotificationPermissionIfNeeded();
    }

    setView('focus');
    updateFocusUI();
    updateFocusTaskCard();
    renderLiveTaskList();

    announce(buildStartMessage(), { interrupt: true, icon: '▶️' });
    prefetchUpcomingFocusAnnouncements();

    startTimerLoop();
    startAudioKeepAlive();
    setFocusMusicPaused(false);
    requestWakeLock();
    if (el.focusTimelineLabels) {
      const nowMsLive = Date.now();
      const nowTimeEl = el.focusTimelineLabels.querySelector('.hcal-now-time');
      if (nowTimeEl) {
        nowTimeEl.textContent = isClockBasedSession()
          ? formatTimeInZone(new Date(nowMsLive), state.timezone, true)
          : formatClock(getCurrentElapsedMs());
      }
      const nextDlPillEl = document.querySelector('.hcal-next-dl-pill[data-due-ms]');
      if (nextDlPillEl) {
        const dueMsLive = Number(nextDlPillEl.getAttribute('data-due-ms') || 0);
        const diffMs = dueMsLive - nowMsLive;
        if (diffMs > 0) {
          const strongEl = nextDlPillEl.querySelector('strong');
          if (strongEl) strongEl.textContent = `in ${formatExactCountdown(diffMs)}`;
          nextDlPillEl.classList.toggle('urgent', diffMs <= 10 * 60000);
        } else {
          // Deadline just passed — force calendar refresh to advance to the next upcoming deadline
          _lastFocusTimelineKey = '';
        }
      }
    }

    syncPipMiniTimer();
  }

  function pauseTimer(speakConfirmation = true) {
    if (state.status !== 'running') return;
    state.elapsedBeforePauseMs = getCurrentElapsedMs();
    state.pausedAtEpochMs = Date.now();
    state.status = 'paused';
    saveActiveSessionSnapshot();
    stopTimerLoop();
    if (state.pauseTickerHandle) {
      clearInterval(state.pauseTickerHandle);
      state.pauseTickerHandle = null;
    }
    state.nextUntimedPauseAnnounceMs = Date.now() + Math.max(10000, (state.pauseAnnounceIntervalSec || 60) * 1000);
    state.pauseTickerHandle = setInterval(() => {
      if (state.status !== 'paused') {
        clearInterval(state.pauseTickerHandle);
        state.pauseTickerHandle = null;
        return;
      }
      if (isClockBasedSession()) {
        if (state.pinnedEndEpochMs > 0 && Date.now() >= state.pinnedEndEpochMs) {
          clearInterval(state.pauseTickerHandle);
          state.pauseTickerHandle = null;
          finishTimerSession(false);
          return;
        }
        _lastFocusTimelineKey = '';
        updateFocusPaceUI(state.elapsedBeforePauseMs);
        syncPipMiniTimer();
      }
      if (!state.timedPauseEndMs && (state.pauseAnnounceIntervalSec || 60) > 0 && Date.now() >= (state.nextUntimedPauseAnnounceMs || 0)) {
        const stepMs = Math.max(10000, (state.pauseAnnounceIntervalSec || 60) * 1000);
        const passedSec = Math.round((Date.now() - state.pausedAtEpochMs) / 1000);
        const mins = Math.round(passedSec / 60);
        const msg = passedSec < 50
          ? `${passedSec} seconds of break passed.`
          : `${mins} ${mins === 1 ? 'minute' : 'minutes'} of break passed.`;
        announce(msg, { interrupt: false, icon: '⏸️', skipDedup: true });
        state.nextUntimedPauseAnnounceMs += stepMs;
      }
    }, 1000);
    stopAudioKeepAlive();
    setFocusMusicPaused(true);
    releaseWakeLock();
    updateFocusUI();
    if (el.focusTimelineLabels) {
      const nowMsLive = Date.now();
      const nowTimeEl = el.focusTimelineLabels.querySelector('.hcal-now-time');
      if (nowTimeEl) {
        nowTimeEl.textContent = isClockBasedSession()
          ? formatTimeInZone(new Date(nowMsLive), state.timezone, true)
          : formatClock(getCurrentElapsedMs());
      }
      const nextDlPillEl = document.querySelector('.hcal-next-dl-pill[data-due-ms]');
      if (nextDlPillEl) {
        const dueMsLive = Number(nextDlPillEl.getAttribute('data-due-ms') || 0);
        const diffMs = dueMsLive - nowMsLive;
        if (diffMs > 0) {
          const strongEl = nextDlPillEl.querySelector('strong');
          if (strongEl) strongEl.textContent = `in ${formatExactCountdown(diffMs)}`;
          nextDlPillEl.classList.toggle('urgent', diffMs <= 10 * 60000);
        } else {
          // Deadline just passed — force calendar refresh to advance to the next upcoming deadline
          _lastFocusTimelineKey = '';
        }
      }
    }

    syncPipMiniTimer();
    const msg = pickReply([
      'The timer has been paused. Take your time.',
      'Got it, the timer is paused.',
      'Timer paused. Just let me know when you are ready to continue.',
    ]);
    announce(msg, { speak: speakConfirmation, interrupt: true, icon: '⏸️' }).finally(() => {
      if (state.micMode && state.view === 'focus') {
        syncServerVoiceConfig();
        if (!state.recognitionActive && state.noelState === 'idle' && !anyModalOpen()) {
          startContinuousWakeListener();
        }
      }
    });
  }

  function clearTimedPause() {
    if (state.timedPauseHandle) {
      clearInterval(state.timedPauseHandle);
      state.timedPauseHandle = null;
    }
    state.timedPauseEndMs = 0;
    state.timedPauseNextAnnounceMs = 0;
    if (state.status === 'paused' && el.statusBadge) {
      el.statusBadge.textContent = 'Paused';
    }
  }

  function startTimedPauseTicker() {
    if (state.timedPauseHandle) {
      clearInterval(state.timedPauseHandle);
      state.timedPauseHandle = null;
    }
    const intervalMs = Math.max(0, (state.pauseAnnounceIntervalSec ?? 60) * 1000);
    const tickTimedPause = () => {
      if (state.status !== 'paused' || !state.timedPauseEndMs) {
        clearTimedPause();
        return;
      }
      const curNow = Date.now();
      const remMs = state.timedPauseEndMs - curNow;
      if (remMs <= 500) {
        clearTimedPause();
        resumeTimer();
        return;
      }
      if (el.statusBadge) {
        el.statusBadge.textContent = `Paused · ${formatClock(remMs)} left`;
      }
      syncPipMiniTimer();
      if (state.timedPauseNextAnnounceMs > 0 && curNow >= state.timedPauseNextAnnounceMs) {
        const wholeMin = Math.round(remMs / 60000);
        const remSpoken = wholeMin >= 1
          ? `${wholeMin} ${wholeMin === 1 ? 'minute' : 'minutes'} left to end your pause.`
          : `${Math.max(1, Math.round(remMs / 1000))} seconds left to end your pause.`;
        announce(remSpoken, { interrupt: false, icon: '⏸️', skipDedup: true });
        if (intervalMs > 0) {
          state.timedPauseNextAnnounceMs += intervalMs;
          if (state.timedPauseNextAnnounceMs >= state.timedPauseEndMs - 5000) {
            state.timedPauseNextAnnounceMs = 0;
          }
        } else {
          state.timedPauseNextAnnounceMs = 0;
        }
        saveActiveSessionSnapshot();
      }
    };
    tickTimedPause();
    state.timedPauseHandle = setInterval(tickTimedPause, 500);
  }

  function applyTimedPause(seconds) {
    const safeSec = Math.max(10, parseInt(seconds, 10) || 60);
    if (state.status === 'running') {
      pauseTimer(false);
    }
    clearTimedPause();
    const now = Date.now();
    const totalMs = safeSec * 1000;
    const intervalMs = Math.max(0, (state.pauseAnnounceIntervalSec ?? 60) * 1000);
    state.timedPauseEndMs = now + totalMs;
    const nextRemMark = intervalMs > 0 && totalMs > 5000 ? Math.floor((totalMs - 1000) / intervalMs) * intervalMs : 0;
    state.timedPauseNextAnnounceMs = nextRemMark >= 5000 ? state.timedPauseEndMs - nextRemMark : 0;
    saveActiveSessionSnapshot();

    const durStr = formatSpokenDuration(totalMs);
    announce(`Paused for ${durStr}.`, { interrupt: true, icon: '⏸️' });
    startTimedPauseTicker();
    try { startAudioKeepAlive(); } catch (_) { }
  }

  function adjustTimedPause(deltaSeconds) {
    const deltaSec = parseInt(deltaSeconds, 10) || 0;
    if (!deltaSec) return;
    if (state.status !== 'paused' || !state.timedPauseEndMs) {
      if (deltaSec > 0) {
        applyTimedPause(Math.max(10, deltaSec));
      } else {
        announce('No active timed pause to shorten.', { interrupt: true, icon: '⏸️' });
      }
      return;
    }
    const now = Date.now();
    const curRemMs = Math.max(0, state.timedPauseEndMs - now);
    const newRemMs = Math.max(10000, curRemMs + deltaSec * 1000);
    state.timedPauseEndMs = now + newRemMs;
    const intervalMs = Math.max(0, (state.pauseAnnounceIntervalSec ?? 60) * 1000);
    const nextRemMark = intervalMs > 0 && newRemMs > 5000 ? Math.floor((newRemMs - 1000) / intervalMs) * intervalMs : 0;
    state.timedPauseNextAnnounceMs = nextRemMark >= 5000 ? state.timedPauseEndMs - nextRemMark : 0;
    saveActiveSessionSnapshot();
    if (el.statusBadge) {
      el.statusBadge.textContent = `Paused · ${formatClock(newRemMs)} left`;
    }
    const deltaWord = deltaSec > 0
      ? `Added ${formatSpokenDuration(deltaSec * 1000)}`
      : `Reduced by ${formatSpokenDuration(Math.abs(deltaSec) * 1000)}`;
    const minsLeft = Math.max(1, Math.round(newRemMs / 60000));
    const remSpoken = newRemMs >= 55000
      ? `${minsLeft} ${minsLeft === 1 ? 'minute' : 'minutes'} left to end your pause.`
      : `${Math.max(1, Math.round(newRemMs / 1000))} seconds left to end your pause.`;
    announce(`${deltaWord}. ${remSpoken}`, { interrupt: true, icon: '⏸️' });
  }

  function resumeTimer() {
    if (state.status !== 'paused') return;
    clearTimedPause();
    const nowResume = Date.now();
    if (state.pauseTickerHandle) {
      clearInterval(state.pauseTickerHandle);
      state.pauseTickerHandle = null;
    }
    if (state.pausedAtEpochMs > 0 && isClockBasedSession()) {
      const activeTask = getCurrentActiveTask();
      if (activeTask && nowResume > state.pausedAtEpochMs + 500) {
        if (!Array.isArray(activeTask.pauseSpans)) activeTask.pauseSpans = [];
        activeTask.pauseSpans.push({ start: state.pausedAtEpochMs, end: nowResume });
      }
    }
    state.pausedAtEpochMs = 0;
    state.runStartEpochMs = nowResume;
    // If clock-pinned, keep the fixed clock end time by adjusting remaining totalMs to match the clock!
    if (state.pinnedEndEpochMs > Date.now() + 5000) {
      const remToPinned = state.pinnedEndEpochMs - Date.now();
      state.totalMs = state.elapsedBeforePauseMs + remToPinned;
      state.totalSeconds = Math.round(state.totalMs / 1000);
      state.nextTimeAnnounceMs = computeNextAlignedAnnounceMs(state.elapsedBeforePauseMs);
    }
    state.status = 'running';
    saveActiveSessionSnapshot();
    _lastFocusTimelineKey = '';
    updateFocusUI();
    if (el.focusTimelineLabels) {
      const nowMsLive = Date.now();
      const nowTimeEl = el.focusTimelineLabels.querySelector('.hcal-now-time');
      if (nowTimeEl) {
        nowTimeEl.textContent = isClockBasedSession()
          ? formatTimeInZone(new Date(nowMsLive), state.timezone, true)
          : formatClock(getCurrentElapsedMs());
      }
      const nextDlPillEl = document.querySelector('.hcal-next-dl-pill[data-due-ms]');
      if (nextDlPillEl) {
        const dueMsLive = Number(nextDlPillEl.getAttribute('data-due-ms') || 0);
        const diffMs = dueMsLive - nowMsLive;
        if (diffMs > 0) {
          const strongEl = nextDlPillEl.querySelector('strong');
          if (strongEl) strongEl.textContent = `in ${formatExactCountdown(diffMs)}`;
          nextDlPillEl.classList.toggle('urgent', diffMs <= 10 * 60000);
        } else {
          // Deadline just passed — force calendar refresh to advance to the next upcoming deadline
          _lastFocusTimelineKey = '';
        }
      }
    }

    syncPipMiniTimer();
    const msg = pickReply([
      'The timer has started again. Welcome back!',
      'Alright, we are back on. The timer is running again.',
      'Timer resumed. You have got this.',
    ]);
    announce(msg, { interrupt: true, icon: '▶️' });
    startTimerLoop();
    startAudioKeepAlive();
    setFocusMusicPaused(false);
    requestWakeLock();
    // Ensure Hey Jerry wake listener (OS-level + browser fallback) is cleanly awake after resume
    if (state.micMode && state.view === 'focus') {
      state.noelState = 'idle';
      if (state.vadAudioCtx && state.vadAudioCtx.state === 'suspended') {
        state.vadAudioCtx.resume().catch(() => { });
      }
      syncServerVoiceConfig();
      setTimeout(() => {
        if (state.micMode && state.view === 'focus' && state.noelState === 'idle' && !state.isSpeaking && !state.osVoiceActive && !state.recognitionActive) {
          startContinuousWakeListener();
        }
      }, 900);
    }
  }

  function onTimerTick() {
    if (state.status !== 'running') return;

    const nowTickMs = Date.now();
    const elapsedMs = state.elapsedBeforePauseMs + (nowTickMs - state.runStartEpochMs);
    const remainingMs =
      isClockBasedSession() && state.pinnedEndEpochMs > 0
        ? Math.max(0, state.pinnedEndEpochMs - nowTickMs)
        : state.totalMs - elapsedMs;

    if (remainingMs <= 0 || (isClockBasedSession() && state.pinnedEndEpochMs > 0 && nowTickMs >= state.pinnedEndEpochMs)) {
      finishTimerSession(false);
      return;
    }

    // Auto-complete checkpoints whose deadline time has passed (unless manually reopened for rescheduling)
    updateLiveClockAndEndTime(nowTickMs);
    let autoCompletedAny = false;
    (state.tasks || []).forEach((t) => {
      if (!t || t.completed || t.skippedByOr || !t.dueBy || t._reopenedManually) return;
      const dMs = getDueByEpochMs(t.dueBy, t.dueDate || null);
      if (dMs !== null && dMs <= nowTickMs) {
        t.completed = true;
        t.completedAt = formatClock(elapsedMs);
        t.completedAtEpochMs = nowTickMs;
        t.completedAtElapsedMs = elapsedMs;
        t.isParallelRunner = false;
        if (Array.isArray(state.parallelTaskIds)) {
          state.parallelTaskIds = state.parallelTaskIds.filter((id) => id !== t.id);
        }
        autoCompletedAny = true;
      }
    });
    if (autoCompletedAny) {
      const remList = state.tasks.filter((x) => !x.completed);
      const doneList = state.tasks.filter((x) => x.completed);
      state.tasks = [...remList, ...doneList];
      const nextActive = getCurrentActiveTask();
      if (nextActive && !nextActive.isParallelRunner) {
        if (!nextActive.startedAtEpochMs) nextActive.startedAtEpochMs = nowTickMs;
        if (nextActive.startedAtElapsedMs == null) nextActive.startedAtElapsedMs = elapsedMs;
      }
      saveTasks();
      saveActiveSessionSnapshot();
      _lastFocusTimelineKey = '';
      renderTasks();
      renderLiveTaskList();
      renderParallelStrip();
      updateFocusTaskCard();
    }

    const modalBusy = anyModalOpen() || state.noelState !== 'idle';

    // Unified JARVIS Announcement Coalescer:
    // If a milestone (Halfway or Final Minute) and a scheduled interval fall within +-5s,
    // merge them into ONE crisp, exact-to-the-second announcement (zero double-speak, zero 10s lag!).
    const intervalDueNow =
      elapsedMs >= state.nextTimeAnnounceMs - 700 && state.nextTimeAnnounceMs < state.totalMs - 1000;
    const intervalWithin5s =
      state.nextTimeAnnounceMs < state.totalMs - 1000 &&
      Math.abs(state.nextTimeAnnounceMs - elapsedMs) <= 5000;

    const halfwayDue =
      state.milestoneCues &&
      !state.halfwayAnnounced &&
      state.totalMs >= 60000 &&
      elapsedMs >= state.totalMs / 2;

    const finalMinuteDue =
      state.milestoneCues &&
      !state.finalMinuteAnnounced &&
      state.totalMs > 90000 &&
      remainingMs <= 60000;

    let handledInterval = false;

    if (finalMinuteDue) {
      state.finalMinuteAnnounced = true;
      if (intervalDueNow || intervalWithin5s) {
        // Coalesce Final Minute + Interval into ONE single on-time clip!
        const announcedElapsed = state.nextTimeAnnounceMs;
        state.nextTimeAnnounceMs += state.timeIntervalSeconds * 1000;
        handledInterval = true;
        if (state.snoozedCount > 0) {
          state.snoozedCount--;
          updateSnoozeUI();
        } else {
          announce(buildTimeAnnouncementMessage(announcedElapsed, 'final_minute'), {
            speak: !modalBusy,
            icon: '🔥',
            maxDelayMs: 15000,
          });
        }
      } else if (state.snoozedCount === 0) {
        announce('One minute remaining.', { speak: !modalBusy, icon: '🔥', maxDelayMs: 4000 });
      }
    } else if (halfwayDue) {
      state.halfwayAnnounced = true;
      if (intervalDueNow || intervalWithin5s) {
        // Coalesce Halfway + Interval into ONE single on-time clip!
        const announcedElapsed = state.nextTimeAnnounceMs;
        state.nextTimeAnnounceMs += state.timeIntervalSeconds * 1000;
        handledInterval = true;
        if (state.snoozedCount > 0) {
          state.snoozedCount--;
          updateSnoozeUI();
        } else {
          announce(buildTimeAnnouncementMessage(announcedElapsed, 'halfway'), {
            speak: !modalBusy,
            icon: '✨',
            maxDelayMs: 15000,
          });
        }
      } else if (state.snoozedCount === 0) {
        announce('Halfway through your timer.', { speak: !modalBusy, icon: '✨', maxDelayMs: 4000 });
      }
    }

    if (!handledInterval && intervalDueNow) {
      // Check if any parallel task's own timer just finished (triggers immediately at 00)
      if (Array.isArray(state.parallelTaskIds) && state.parallelTaskIds.length) {
        const activeMain = getCurrentActiveTask();
        const nowCheck = Date.now();
        state.parallelTaskIds.forEach((pid) => {
          const pt = state.tasks.find((x) => x.id === pid && !x.completed);
          if (pt && (!activeMain || pt.id !== activeMain.id) && pt.estMinutes > 0 && pt.startedAtEpochMs > 0 && !pt.parallelDoneAnnounced) {
            if (nowCheck >= pt.startedAtEpochMs + pt.estMinutes * 60000) {
              pt.parallelDoneAnnounced = true;
              saveTasks();
              announce(`${pt.title}'s ${pt.estMinutes}-minute timer is up.`, { interrupt: true, icon: '🔔' });
            }
          }
        });
      }

      const stepMs = state.timeIntervalSeconds * 1000;
      // Guard against huge stale backlog (e.g., after sleep/hibernate >60s): jump forward instead of speaking missed intervals
      if (elapsedMs - state.nextTimeAnnounceMs > 60000 && stepMs > 0) {
        while (state.nextTimeAnnounceMs <= elapsedMs + 500 && state.nextTimeAnnounceMs < state.totalMs) {
          state.nextTimeAnnounceMs += stepMs;
        while (stepMs > 0 && state.nextTimeAnnounceMs <= elapsedMs + 500 && state.nextTimeAnnounceMs < state.totalMs) {
          state.nextTimeAnnounceMs += stepMs;
        }

          // Check if any parallel task's own timer just finished
          if (Array.isArray(state.parallelTaskIds) && state.parallelTaskIds.length) {
            const activeMain = getCurrentActiveTask();
            const nowCheck = Date.now();
            state.parallelTaskIds.forEach((pid) => {
              const pt = state.tasks.find((x) => x.id === pid && !x.completed);
              if (pt && (!activeMain || pt.id !== activeMain.id) && pt.estMinutes > 0 && pt.startedAtEpochMs > 0 && !pt.parallelDoneAnnounced) {
                if (nowCheck >= pt.startedAtEpochMs + pt.estMinutes * 60000) {
                  pt.parallelDoneAnnounced = true;
                  saveTasks();
                  announce(`${pt.title}'s ${pt.estMinutes}-minute timer is up.`, { interrupt: true, icon: '🔔' });
                }
              }
            });
          }
        }
      } else {
        const announcedElapsed = state.nextTimeAnnounceMs;
        const remAtTick = state.totalMs - announcedElapsed;
        let milestonePrefix = '';
        if (state.milestoneCues && !state.finalMinuteAnnounced && state.totalMs > 90000 && Math.abs(remAtTick - 60000) <= 5000) {
          state.finalMinuteAnnounced = true;
          milestonePrefix = 'final_minute';
        } else if (state.milestoneCues && !state.halfwayAnnounced && state.totalMs >= 60000 && Math.abs(announcedElapsed - state.totalMs / 2) <= 5000) {
          state.halfwayAnnounced = true;
          milestonePrefix = 'halfway';
        }

        state.nextTimeAnnounceMs += stepMs;
        while (stepMs > 0 && state.nextTimeAnnounceMs <= elapsedMs + 500 && state.nextTimeAnnounceMs < state.totalMs) {
          state.nextTimeAnnounceMs += stepMs;
        }

        if (state.snoozedCount > 0) {
          state.snoozedCount--;
          updateSnoozeUI();
        } else {
          const annTask = state.announcementTaskId
            ? state.tasks.find((x) => x.id === state.announcementTaskId && !x.completed)
            : null;
          const activeMain = getCurrentActiveTask();
          let msg;
          if (state.announceTarget !== 'deadline' && annTask && (!activeMain || annTask.id !== activeMain.id)) {
            const parElapsedMs = annTask.startedAtEpochMs ? Math.max(0, Date.now() - annTask.startedAtEpochMs) : 0;
            const parEstMs = annTask.estMinutes ? annTask.estMinutes * 60000 : 0;
            if (parEstMs > 0) {
              const parRemMs = parEstMs - parElapsedMs;
              if (parRemMs > 0) {
                msg = `${annTask.title}: ${formatJerryDuration(parRemMs)} left.`;
              } else {
                msg = `${annTask.title} took ${formatJerryDuration(parElapsedMs)} already.`;
              }
            } else {
              msg = `${annTask.title}: ${formatJerryDuration(parElapsedMs)} elapsed.`;
            }
          } else {
            msg = buildTimeAnnouncementMessage(announcedElapsed, milestonePrefix);
          }
          announce(msg, { speak: !anyModalOpen(), icon: '⏱️', maxDelayMs: 15000, skipDedup: true });
        }
      }

      if (state.nextTimeAnnounceMs < state.totalMs - 1000) {
        const nextRem = state.totalMs - state.nextTimeAnnounceMs;
        let nextPrefix = '';
        if (state.milestoneCues && state.totalMs > 90000 && Math.abs(nextRem - 60000) <= 5000) {
          nextPrefix = 'final_minute';
        } else if (state.milestoneCues && state.totalMs >= 60000 && Math.abs(state.nextTimeAnnounceMs - state.totalMs / 2) <= 5000) {
          nextPrefix = 'halfway';
        }
        prefetchSpeech(buildTimeAnnouncementMessage(state.nextTimeAnnounceMs, nextPrefix));
      }
    }

    checkTaskPaceNudges(elapsedMs, modalBusy);
    updateFocusNumbers(elapsedMs, nowTickMs);
    updateFocusPaceUI(elapsedMs);
  }

  function updateFocusNumbers(elapsedMs, nowOverrideMs) {
    const nowMsLive = nowOverrideMs || Date.now();
    const remainingMs =
      state.status === 'running' && isClockBasedSession() && state.pinnedEndEpochMs > 0
        ? Math.max(0, state.pinnedEndEpochMs - nowMsLive)
        : Math.max(0, state.totalMs - elapsedMs);
    const nextGate =
      state.timerDisplayMode === 'checkpoint'
        ? (computeTaskSchedule().gates || [])
            .filter((g) => g && g.dueMs && g.dueMs > nowMsLive)
            .sort((a, b) => a.dueMs - b.dueMs)[0]
        : null;
    const pct = nextGate
      ? Math.min(100, Math.max(0, Math.round((elapsedMs / Math.max(1, nextGate.dueMs - (nowMsLive - elapsedMs))) * 100)))
      : state.totalMs > 0
        ? Math.min(100, Math.round((elapsedMs / state.totalMs) * 100))
        : 0;
    const remStr = nextGate ? formatClock(nextGate.dueMs - nowMsLive) : formatClock(remainingMs);

    el.remainingDisplay.textContent = remStr;
    el.elapsedDisplay.textContent = formatClockFloor(elapsedMs);
    el.progressPctDisplay.textContent = `${pct}%`;
    el.progressBar.style.width = `${pct}%`;

    if (state.nextTimeAnnounceMs < state.totalMs - 1000) {
      const toNextMs = Math.max(0, state.nextTimeAnnounceMs - elapsedMs);
      el.nextUpdateDisplay.textContent =
        state.snoozedCount > 0 ? `${formatClock(toNextMs)} (snoozed)` : formatClock(toNextMs);
    } else {
      el.nextUpdateDisplay.textContent = 'None';
    }

    const activeTask = state.tasks.find((t) => !t.completed);
    const taskSuffix = activeTask ? ` · ${activeTask.title.slice(0, 28)}` : '';
    if (state.status === 'running') {
      document.title = `${remStr}${taskSuffix} | Focus Keep`;
    } else if (state.status === 'paused') {
      document.title = `Paused ${remStr}${taskSuffix} | Focus Keep`;
    }

    updateLiveFavicon(pct, state.status, state.noelState !== 'idle');
    if (el.focusTimelineLabels) {
      const nowTimeEl = el.focusTimelineLabels.querySelector('.hcal-now-time');
      if (nowTimeEl) {
        nowTimeEl.textContent = isClockBasedSession()
          ? formatTimeInZone(new Date(nowMsLive), state.timezone, true)
          : formatClock(getCurrentElapsedMs());
      }
      const nextDlPillEl = document.querySelector('.hcal-next-dl-pill[data-due-ms]');
      if (nextDlPillEl) {
        const dueMsLive = Number(nextDlPillEl.getAttribute('data-due-ms') || 0);
        const diffMs = dueMsLive - nowMsLive;
        if (diffMs > 0) {
          const strongEl = nextDlPillEl.querySelector('strong');
          if (strongEl) strongEl.textContent = `in ${formatExactCountdown(diffMs)}`;
          nextDlPillEl.classList.toggle('urgent', diffMs <= 10 * 60000);
        } else {
          // Deadline just passed — force calendar refresh to advance to the next upcoming deadline
          _lastFocusTimelineKey = '';
        }
      }
    }

    syncPipMiniTimer();
  }

  function updateFocusUI() {
    const isRunning = state.status === 'running';
    const isPaused = state.status === 'paused';

    const tpMenu = document.getElementById('timedPauseMenu');
    if (tpMenu && !isRunning) tpMenu.classList.add('hidden');
    el.pauseTimerBtn.classList.toggle('hidden', !isRunning);
    el.resumeTimerBtn.classList.toggle('hidden', !isPaused);

    el.statusBadge.className = `status-badge ${isPaused ? 'paused' : 'running'}`;
    el.statusBadge.textContent = isPaused ? 'Paused' : 'Running';

    updateFocusNumbers(getCurrentElapsedMs());
    updateFocusTaskCard();
    updateLiveClockAndEndTime();
  }

  // =========================================================================
  // Session History & Daily Reflection Log
  // =========================================================================
  function recordSessionHistory(completed, remaining, elapsedSec) {
    const entry = {
      id: `sess_${Date.now()}`,
      endedAt: new Date().toISOString(),
      durationSeconds: state.totalSeconds,
      elapsedSeconds: Math.min(state.totalSeconds, Math.round(elapsedSec)),
      completedTasks: completed.map((t) => t.title),
      remainingTasks: remaining.map((t) => t.title),
      mainNote: (() => {
        const mn = loadMainNote();
        return (mn && (mn.body || '').trim()) ? { title: mn.title || 'Main Notes', body: mn.body } : null;
      })(),
      taskNotes: [...completed, ...remaining]
        .filter((t) => t && (t.note || '').trim())
        .map((t) => ({ title: t.title, note: t.note })),
      reflection: state.currentReflectionNotes ? { ...state.currentReflectionNotes } : null,
    };

    state.history.unshift(entry);
    if (state.history.length > 100) state.history.pop();
    state.currentReflectionNotes = null;
    saveHistory();
  }

  function renderHistoryModal() {
    el.clearAllHistoryBtn.classList.toggle('hidden', state.history.length === 0);

    if (state.history.length === 0) {
      el.historyList.innerHTML =
        '<div class="history-empty">No completed sessions yet. Your sessions and reflection notes will appear here.</div>';
      return;
    }

    el.historyList.innerHTML = '';

    state.history.forEach((item) => {
      const card = document.createElement('div');
      card.className = 'history-card';

      const dt = new Date(item.endedAt);
      const dateStr = new Intl.DateTimeFormat('en-US', {
        timeZone: state.timezone,
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      }).format(dt);

      const doneChips = (item.completedTasks || [])
        .map((t) => `<span class="history-chip done">✓ ${escapeHtml(t)}</span>`)
        .join('');
      const remChips = (item.remainingTasks || [])
        .map((t) => `<span class="history-chip rem">⏳ ${escapeHtml(t)}</span>`)
        .join('');

      let notesHtml = '';
      const r = item.reflection;
      if (r && (r.cue || r.process || r.association || r.impact)) {
        const lines = [];
        if (r.cue) lines.push(`<div><strong>Cue:</strong> ${escapeHtml(r.cue)}</div>`);
        if (r.process) lines.push(`<div><strong>Process:</strong> ${escapeHtml(r.process)}</div>`);
        if (r.association) lines.push(`<div><strong>Association:</strong> ${escapeHtml(r.association)}</div>`);
        if (r.impact) lines.push(`<div><strong>Impact focus:</strong> ${escapeHtml(r.impact)}</div>`);
        notesHtml = `<div class="history-notes">${lines.join('')}</div>`;
      }

      card.innerHTML = `
        <div class="history-card-top">
          <div>
            <div class="history-date">${escapeHtml(dateStr)}</div>
            <div class="history-meta">Planned ${formatHms(item.durationSeconds)} · Focused ${formatHms(item.elapsedSeconds)}</div>
          </div>
          <button type="button" class="btn btn-ghost btn-xs delete-history-btn">Delete</button>
        </div>
        ${doneChips || remChips ? `<div class="history-tasks-row">${doneChips}${remChips}</div>` : ''}
        ${item.mainNote && item.mainNote.body ? `<div class="history-note-item"><strong>${escapeHtml(item.mainNote.title || 'Main Notes')}:</strong> ${escapeHtml(item.mainNote.body)}</div>` : ''}
        ${Array.isArray(item.taskNotes) && item.taskNotes.length ? item.taskNotes.map((tn) => `<div class="history-note-item"><strong>${escapeHtml(tn.title)}:</strong> ${escapeHtml(tn.note)}</div>`).join('') : ''}
        ${notesHtml}
      `;

      card.querySelector('.delete-history-btn').addEventListener('click', () => {
        if (!confirm('Delete this session from history?')) return;
        state.history = state.history.filter((h) => h.id !== item.id);
        saveHistory();
        renderHistoryModal();
      });

      el.historyList.appendChild(card);
    });
  }

  // =========================================================================
  // End-of-Timer Summary (3 Buttons) & 5-Question Reflection Checklist
  // =========================================================================
  function finishTimerSession(endedEarly = false, customFinishMsg = '') {
    const elapsedSec = getCurrentElapsedMs() / 1000;
    state.status = 'idle';
    if (state.pauseTickerHandle) {
      clearInterval(state.pauseTickerHandle);
      state.pauseTickerHandle = null;
    }
    state.pausedAtEpochMs = 0;
    clearTimedPause();
    stopTimerLoop();
    releaseWakeLock();
    closePipMiniTimer();
    closeCmdConfirmModal();
    closeAllDoneChoiceModal();
    closeIntervalWizard();
    closeAllPopovers();
    resetNoelSession();
    stopVadMonitor();
    stopFocusMusic(true);

    state.elapsedBeforePauseMs = 0;
    state.snoozedCount = 0;
    state.pinnedEndClock = '';
    state.pinnedEndEpochMs = 0;
    saveActiveSessionSnapshot();
    document.title = DEFAULT_TITLE;
    updateLiveFavicon(0, 'idle', false);

    const totalTasksCount = state.tasks.length;
    const completed = state.tasks.filter((t) => t.completed);
    const remaining = state.tasks.filter((t) => !t.completed);

    recordSessionHistory(completed, remaining, elapsedSec);

    state.pendingRemainingTasks = remaining.map((t) => ({ ...t }));
    state.tasks = [];
    saveTasks();

    const finishMsg =
      customFinishMsg ||
      (endedEarly
        ? `The timer has ended. You completed ${completed.length} of ${totalTasksCount} tasks.`
        : `Time is up! You completed ${completed.length} of ${totalTasksCount} tasks.`);

    // Pre-fetch finish message while the subtle ending bell rings so voice starts right after the bell
    if (state.voiceMode) {
      prefetchSpeech(finishMsg);
    }
    playEndingBell().then(() => {
      announce(finishMsg, { interrupt: true, icon: '🏁' }).finally(() => {
        stopAudioKeepAlive();
      });
    });

    el.summaryCompletedCount.textContent = String(completed.length);
    el.summaryRemainingCount.textContent = String(remaining.length);

    el.summaryCompletedList.innerHTML =
      completed.length > 0
        ? completed.map((t) => `<li>${escapeHtml(t.title)}</li>`).join('')
        : '<li class="summary-empty">No tasks completed yet.</li>';

    el.summaryRemainingList.innerHTML =
      remaining.length > 0
        ? remaining.map((t) => `<li>${escapeHtml(t.title)}</li>`).join('')
        : '<li class="summary-empty">All tasks completed!</li>';

    if (remaining.length > 0) {
      el.summarySubtitle.textContent = `You have ${remaining.length} remaining ${remaining.length === 1 ? 'task' : 'tasks'
        }.`;
      el.summaryActionsRemaining.classList.remove('hidden');
      el.summaryActionsAllDone.classList.add('hidden');
    } else {
      el.summarySubtitle.textContent =
        totalTasksCount > 0
          ? 'Great work! Every task on your list is complete.'
          : 'Your focus timer finished cleanly.';
      el.summaryActionsRemaining.classList.add('hidden');
      el.summaryActionsAllDone.classList.remove('hidden');
    }

    el.summaryModal.classList.remove('hidden');
  }

  function openReflectionModal() {
    el.summaryModal.classList.add('hidden');
    state.reflectionAnswers = { q1: null, q2: null, q3: null, q4: null, q5: null };
    el.cueInput.value = '';
    el.processInput.value = '';
    el.associationInput.value = '';
    el.impactInput.value = '';

    const uncompleted = state.pendingRemainingTasks;
    el.reflectionTaskCount.textContent = String(uncompleted.length);
    el.reflectionTaskList.innerHTML = uncompleted.map((t) => `<li>${escapeHtml(t.title)}</li>`).join('');

    updateReflectionUI();
    el.reflectionModal.classList.remove('hidden');
  }

  function updateReflectionUI() {
    const keys = ['q1', 'q2', 'q3', 'q4', 'q5'];
    let yesCount = 0;
    let answeredCount = 0;

    keys.forEach((k) => {
      const val = state.reflectionAnswers[k];
      if (val === 'yes') yesCount++;
      if (val === 'yes' || val === 'no') answeredCount++;

      const item = el.reflectionModal.querySelector(`.reflection-item[data-q="${k}"]`);
      item.classList.toggle('answered-yes', val === 'yes');
      item.classList.toggle('answered-no', val === 'no');

      item.querySelectorAll('.yn-btn').forEach((btn) => {
        btn.classList.toggle('selected-yes', btn.dataset.val === 'yes' && val === 'yes');
        btn.classList.toggle('selected-no', btn.dataset.val === 'no' && val === 'no');
      });
    });

    el.reflectionProgress.textContent = `${answeredCount} / 5 answered (${yesCount} Yes)`;
    el.unlockTimerBtn.disabled = answeredCount < 5;
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // =========================================================================
  // Event Listeners
  // =========================================================================
  function bindEvents() {
    el.timezoneSelect.addEventListener('change', () => {
      state.timezone = el.timezoneSelect.value;
      saveSettings();
      updateLiveClockAndEndTime();
    });

    const allHmsInputs = [
      el.totalHoursInput,
      el.totalMinutesInput,
      el.totalSecondsInput,
      el.timeIntHoursInput,
      el.timeIntMinutesInput,
      el.timeIntSecondsInput,
      el.liveTimeIntHours,
      el.liveTimeIntMinutes,
      el.liveTimeIntSeconds,
      el.addTimeHours,
      el.addTimeMinutes,
      el.addTimeSeconds,
      el.wizardHoursInput,
      el.wizardMinutesInput,
      el.wizardSecondsInput,
    ];

    allHmsInputs.forEach((inp) => {
      inp.addEventListener('focus', () => inp.select());
      inp.addEventListener('blur', () => {
        const max = parseInt(inp.max, 10) || 59;
        const val = Math.max(0, Math.min(max, parseInt(inp.value, 10) || 0));
        inp.value = String(val).padStart(2, '0');
        updateLiveClockAndEndTime();
      });
    });

    const targetEndClockBtn = document.getElementById('targetEndClockBtn');
    const targetEndClockDisplay = document.getElementById('targetEndClockDisplay');
    const updateTargetEndClockDisplay = (hhmm) => {
      if (!targetEndClockDisplay) return;
      if (hhmm) {
        targetEndClockDisplay.textContent = formatDueByDisplay(hhmm) || hhmm;
        targetEndClockDisplay.classList.remove('is-placeholder');
      } else {
        targetEndClockDisplay.textContent = 'Pick time';
        targetEndClockDisplay.classList.add('is-placeholder');
      }
    };
    updateTargetEndClockDisplay(state.pinnedEndClock || (el.targetEndClockInput ? el.targetEndClockInput.value : ''));

    const updateTargetEndDateDisplay = (dateKey) => {
      if (el.targetEndDateInput) el.targetEndDateInput.value = dateKey || '';
      if (el.targetEndDateDisplay) el.targetEndDateDisplay.textContent = formatEndDatePillLabel(dateKey);
    };
    updateTargetEndDateDisplay(state.pinnedEndEpochMs > 0 ? getLocalDateKey(new Date(state.pinnedEndEpochMs)) : getLocalDateKey(new Date()));

    if (el.targetEndDateBtn) {
      el.targetEndDateBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const curKey = (el.targetEndDateInput && el.targetEndDateInput.value) || getLocalDateKey(new Date());
        openDateCalendarPopover(el.targetEndDateBtn, curKey, (pickedKey) => {
          updateTargetEndDateDisplay(pickedKey);
          if (el.targetEndClockInput && el.targetEndClockInput.value) {
            el.targetEndClockInput.dispatchEvent(new Event('change'));
          }
        });
      });
    }

    const calPrevBtn = document.getElementById('dateCalPrevBtn');
    const calNextBtn = document.getElementById('dateCalNextBtn');
    const calTodayBtn = document.getElementById('dateCalTodayBtn');
    const calTomBtn = document.getElementById('dateCalTomorrowBtn');
    if (calPrevBtn) {
      calPrevBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        _dateCalState.viewMonth -= 1;
        if (_dateCalState.viewMonth < 0) { _dateCalState.viewMonth = 11; _dateCalState.viewYear -= 1; }
        renderDateCalendarGrid();
      });
    }
    if (calNextBtn) {
      calNextBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        _dateCalState.viewMonth += 1;
        if (_dateCalState.viewMonth > 11) { _dateCalState.viewMonth = 0; _dateCalState.viewYear += 1; }
        renderDateCalendarGrid();
      });
    }
    if (calTodayBtn) {
      calTodayBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const key = getLocalDateKey(new Date());
        const cb = _dateCalState.onSelect;
        closeDateCalendarPopover();
        if (typeof cb === 'function') cb(key);
      });
    }
    if (calTomBtn) {
      calTomBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const now = new Date();
        const key = getLocalDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
        const cb = _dateCalState.onSelect;
        closeDateCalendarPopover();
        if (typeof cb === 'function') cb(key);
      });
    }
    document.addEventListener('click', (e) => {
      const pop = document.getElementById('dateCalendarPopover');
      if (pop && !pop.classList.contains('hidden') && !pop.contains(e.target) && (!_dateCalState.anchorEl || !_dateCalState.anchorEl.contains(e.target))) {
        closeDateCalendarPopover();
      }
    });

    [el.totalHoursInput, el.totalMinutesInput, el.totalSecondsInput].forEach((inp) => {
      inp.addEventListener('input', () => {
        state.pinnedEndClock = '';
        state.pinnedEndEpochMs = 0;
        if (el.targetEndClockInput) el.targetEndClockInput.value = '';
        updateTargetEndClockDisplay('');
        updateTargetEndDateDisplay(getLocalDateKey(new Date()));
        const sec = getHmsSeconds(el.totalHoursInput, el.totalMinutesInput, el.totalSecondsInput);
        suggestDefaultIntervalIfZero(sec);
        updateLiveClockAndEndTime();
      });
    });

    if (el.targetEndClockInput) {
      el.targetEndClockInput.addEventListener('change', () => {
        const hhmm = (el.targetEndClockInput.value || '').trim();
        updateTargetEndClockDisplay(hhmm);
        if (!hhmm) {
          state.pinnedEndClock = '';
          state.pinnedEndEpochMs = 0;
          return;
        }
        const dateKey = (el.targetEndDateInput && el.targetEndDateInput.value) || getLocalDateKey(new Date());
        const res = buildTargetEpochFromDateAndClock(dateKey, hhmm, true);
        if (!res || !res.epochMs) {
          showToast('Selected date & time is in the past.', '⚠️');
          return;
        }
        updateTargetEndDateDisplay(res.dateKey);
        const diffSec = Math.round((res.epochMs - Date.now()) / 1000);
        state.pinnedEndClock = hhmm;
        state.pinnedEndEpochMs = res.epochMs;
        setHmsInputs(el.totalHoursInput, el.totalMinutesInput, el.totalSecondsInput, diffSec);
        suggestDefaultIntervalIfZero(diffSec);
        updateLiveClockAndEndTime();
      });
    }

    // Alarm-Style Analog Clock Time Picker (reusable across all clock inputs)
    (() => {
      const modal = document.getElementById('alarmClockModal');
      const titleEl = document.getElementById('alarmClockTitle');
      const hourBtn = document.getElementById('clockHourBtn');
      const minBtn = document.getElementById('clockMinBtn');
      const amBtn = document.getElementById('clockAmBtn');
      const pmBtn = document.getElementById('clockPmBtn');
      const dial = document.getElementById('clockDial');
      const hand = document.getElementById('clockHand');
      const numbersEl = document.getElementById('clockNumbers');
      const clearBtn = document.getElementById('clockClearBtn');
      const cancelBtn = document.getElementById('clockCancelBtn');
      const okBtn = document.getElementById('clockOkBtn');
      if (!modal || !dial) return;

      let mode = 'hour'; // 'hour' | 'minute'
      let selHour12 = 12; // 1..12
      let selMin = 0; // 0..59
      let selPeriod = 'PM'; // 'AM' | 'PM'
      let isDragging = false;
      let activeOnSelect = null;

      const renderClock = (skipFocusedInput = false) => {
        if (!(skipFocusedInput && document.activeElement === hourBtn)) {
          hourBtn.value = String(selHour12).padStart(2, '0');
        }
        if (!(skipFocusedInput && document.activeElement === minBtn)) {
          minBtn.value = String(selMin).padStart(2, '0');
        }
        hourBtn.classList.toggle('active', mode === 'hour');
        minBtn.classList.toggle('active', mode === 'minute');
        amBtn.classList.toggle('active', selPeriod === 'AM');
        pmBtn.classList.toggle('active', selPeriod === 'PM');

        const deg = mode === 'hour' ? (selHour12 % 12) * 30 : selMin * 6;
        hand.style.transform = `translate(-50%, -100%) rotate(${deg}deg)`;

        numbersEl.innerHTML = '';
        const radius = 92;
        const center = 122;
        for (let i = 0; i < 12; i++) {
          const angleRad = ((i * 30 - 90) * Math.PI) / 180;
          const x = center + radius * Math.cos(angleRad);
          const y = center + radius * Math.sin(angleRad);
          const span = document.createElement('span');
          span.className = 'clock-number';
          span.style.left = `${x}px`;
          span.style.top = `${y}px`;
          if (mode === 'hour') {
            const val = i === 0 ? 12 : i;
            span.textContent = String(val);
            if (val === selHour12) span.classList.add('selected');
          } else {
            const val = i * 5;
            span.textContent = String(val).padStart(2, '0');
            if (val === selMin) span.classList.add('selected');
          }
          numbersEl.appendChild(span);
        }
      };

      const updateFromPointer = (clientX, clientY, isInitialClick = false) => {
        const rect = dial.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        let angle = (Math.atan2(clientY - cy, clientX - cx) * 180) / Math.PI + 90;
        if (angle < 0) angle += 360;
        if (mode === 'hour') {
          const idx = Math.round(angle / 30) % 12;
          selHour12 = idx === 0 ? 12 : idx;
        } else {
          const rawMin = Math.round(angle / 6) % 60;
          if (isInitialClick) {
            const nearestQuarter = (Math.round(rawMin / 15) * 15) % 60;
            const dist = Math.min(Math.abs(rawMin - nearestQuarter), 60 - Math.abs(rawMin - nearestQuarter));
            selMin = dist <= 1 ? nearestQuarter : rawMin;
          } else {
            selMin = rawMin;
          }
        }
        renderClock();
      };

      dial.addEventListener('pointerdown', (e) => {
        isDragging = true;
        hand.classList.add('is-dragging');
        dial.setPointerCapture(e.pointerId);
        updateFromPointer(e.clientX, e.clientY, true);
      });

      dial.addEventListener('pointermove', (e) => {
        if (!isDragging) return;
        updateFromPointer(e.clientX, e.clientY, false);
      });

      const finishDrag = () => {
        if (!isDragging) return;
        isDragging = false;
        hand.classList.remove('is-dragging');
        if (mode === 'hour') {
          mode = 'minute';
          renderClock();
        }
      };
      dial.addEventListener('pointerup', finishDrag);
      dial.addEventListener('pointercancel', finishDrag);

      hourBtn.addEventListener('focus', () => {
        mode = 'hour';
        renderClock(true);
        hourBtn.select();
      });
      hourBtn.addEventListener('input', () => {
        const digits = hourBtn.value.replace(/\D/g, '').slice(0, 2);
        hourBtn.value = digits;
        if (!digits) return;
        const val = parseInt(digits, 10);
        if (val >= 1 && val <= 12) {
          selHour12 = val;
        } else if (val >= 13 && val <= 23) {
          selHour12 = val - 12;
          selPeriod = 'PM';
        } else if (val === 0 && digits.length === 2) {
          selHour12 = 12;
          selPeriod = 'AM';
        }
        renderClock(true);
      });
      hourBtn.addEventListener('blur', () => {
        hourBtn.value = String(selHour12).padStart(2, '0');
      });
      hourBtn.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          okBtn.click();
        }
      });

      minBtn.addEventListener('focus', () => {
        mode = 'minute';
        renderClock(true);
        minBtn.select();
      });
      minBtn.addEventListener('input', () => {
        const digits = minBtn.value.replace(/\D/g, '').slice(0, 2);
        minBtn.value = digits;
        if (!digits) return;
        const val = Math.min(59, parseInt(digits, 10));
        selMin = val;
        renderClock(true);
      });
      minBtn.addEventListener('blur', () => {
        minBtn.value = String(selMin).padStart(2, '0');
      });
      minBtn.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          okBtn.click();
        }
      });
      amBtn.addEventListener('click', () => {
        selPeriod = 'AM';
        renderClock();
      });
      pmBtn.addEventListener('click', () => {
        selPeriod = 'PM';
        renderClock();
      });

      const openPicker = ({ title = 'SELECT TIME', value = '', onSelect = null } = {}) => {
        if (titleEl) titleEl.textContent = title;
        activeOnSelect = onSelect;
        if (/^\d{1,2}:\d{2}$/.test(value)) {
          const [h24, m] = value.split(':').map((n) => parseInt(n, 10));
          selPeriod = h24 >= 12 ? 'PM' : 'AM';
          selHour12 = h24 % 12 || 12;
          selMin = m;
        } else {
          const d = new Date(Date.now() + 60 * 60 * 1000);
          const h24 = d.getHours();
          selPeriod = h24 >= 12 ? 'PM' : 'AM';
          selHour12 = h24 % 12 || 12;
          selMin = (Math.round(d.getMinutes() / 5) * 5) % 60;
        }
        mode = 'hour';
        renderClock();
        modal.classList.remove('hidden');
      };

      window.__openAlarmClockPicker = openPicker;

      const closePicker = () => modal.classList.add('hidden');

      cancelBtn.addEventListener('click', closePicker);
      modal.addEventListener('click', (e) => {
        if (e.target === modal) closePicker();
      });

      clearBtn.addEventListener('click', () => {
        if (activeOnSelect) activeOnSelect('');
        closePicker();
      });

      okBtn.addEventListener('click', () => {
        let h24 = selHour12 % 12;
        if (selPeriod === 'PM') h24 += 12;
        const hhmm = `${String(h24).padStart(2, '0')}:${String(selMin).padStart(2, '0')}`;
        if (activeOnSelect) activeOnSelect(hhmm);
        closePicker();
      });

      // Reusable inline-editable time widget: type Hour / Min directly, any key or click toggles AM/PM,
      // and ONLY clicking the clock icon opens the analog clock modal.
      const enhanceInlineClockField = (hostEl, hiddenInput, pickerTitle, onCommit) => {
        if (!hostEl || !hiddenInput || hostEl.dataset.icfBound === '1') return null;
        hostEl.dataset.icfBound = '1';
        const wrap = document.createElement('div');
        wrap.className = 'inline-clock-field';
        if (hostEl.classList.contains('flex-1')) wrap.classList.add('flex-1');
        wrap.innerHTML = `
          <div class="icf-inputs">
            <input type="text" class="icf-seg icf-h" inputmode="numeric" maxlength="2" placeholder="--" aria-label="Hour" />
            <span class="icf-colon">:</span>
            <input type="text" class="icf-seg icf-m" inputmode="numeric" maxlength="2" placeholder="--" aria-label="Minute" />
            <button type="button" class="icf-ampm" aria-label="Toggle AM or PM">PM</button>
          </div>
          <button type="button" class="icf-clock-trigger" data-ui-tip="Open clock" aria-label="Open clock">
            <svg class="mono-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>
          </button>
        `;
        hostEl.replaceWith(wrap);

        const hInp = wrap.querySelector('.icf-h');
        const mInp = wrap.querySelector('.icf-m');
        const ampmBtn = wrap.querySelector('.icf-ampm');
        const clockBtn = wrap.querySelector('.icf-clock-trigger');

        const syncFromValue = (hhmm) => {
          const m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})$/);
          if (!m) {
            hInp.value = '';
            mInp.value = '';
            ampmBtn.textContent = new Date().getHours() >= 12 ? 'PM' : 'AM';
            return;
          }
          const h24 = parseInt(m[1], 10);
          const min = parseInt(m[2], 10);
          const period = h24 >= 12 ? 'PM' : 'AM';
          const h12 = h24 % 12 || 12;
          hInp.value = String(h12).padStart(2, '0');
          mInp.value = String(min).padStart(2, '0');
          ampmBtn.textContent = period;
        };

        const syncHiddenValue = () => {
          const hRaw = parseInt(hInp.value, 10);
          const mRaw = parseInt(mInp.value, 10);
          if (Number.isNaN(hRaw) || hRaw < 1 || hRaw > 12) return '';
          const safeMin = Number.isNaN(mRaw) ? 0 : Math.max(0, Math.min(59, mRaw));
          let h24 = hRaw % 12;
          if (ampmBtn.textContent === 'PM') h24 += 12;
          const hhmm = `${String(h24).padStart(2, '0')}:${String(safeMin).padStart(2, '0')}`;
          hiddenInput.value = hhmm;
          return hhmm;
        };

        const emitCurrent = () => {
          const hhmm = syncHiddenValue();
          if (hhmm && typeof onCommit === 'function') onCommit(hhmm);
        };

        hInp.addEventListener('focus', () => hInp.select());
        mInp.addEventListener('focus', () => mInp.select());

        hInp.addEventListener('input', () => {
          const digits = hInp.value.replace(/\D/g, '').slice(0, 2);
          hInp.value = digits;
          if (!digits) return;
          const v = parseInt(digits, 10);
          if (v > 12) hInp.value = '12';
          if (digits.length === 2 || (digits.length === 1 && v >= 2)) {
            if (!mInp.value) mInp.value = '00';
            syncHiddenValue();
            if (digits.length === 2) {
              mInp.focus();
              mInp.select();
            }
          }
        });
        hInp.addEventListener('blur', (e) => {
          const v = parseInt(hInp.value, 10);
          if (!Number.isNaN(v) && v >= 1 && v <= 12) {
            hInp.value = String(v).padStart(2, '0');
            if (!mInp.value) mInp.value = '00';
            syncHiddenValue();
            if (!wrap.contains(e.relatedTarget)) emitCurrent();
          }
        });

        mInp.addEventListener('input', () => {
          const digits = mInp.value.replace(/\D/g, '').slice(0, 2);
          mInp.value = digits;
          if (!digits) return;
          const v = parseInt(digits, 10);
          if (v > 59) mInp.value = '59';
          syncHiddenValue();
        });
        mInp.addEventListener('blur', (e) => {
          const v = parseInt(mInp.value, 10);
          if (!Number.isNaN(v) && v >= 0 && v <= 59) {
            mInp.value = String(v).padStart(2, '0');
            syncHiddenValue();
            if (!wrap.contains(e.relatedTarget)) emitCurrent();
          }
        });

        const togglePeriod = () => {
          ampmBtn.textContent = ampmBtn.textContent === 'AM' ? 'PM' : 'AM';
          syncHiddenValue();
        };
        ampmBtn.addEventListener('click', togglePeriod);
        ampmBtn.addEventListener('blur', (e) => {
          if (!wrap.contains(e.relatedTarget)) emitCurrent();
        });
        ampmBtn.addEventListener('keydown', (e) => {
          if (e.key === 'Tab' || e.key === 'Escape' || e.key === 'Enter') return;
          e.preventDefault();
          togglePeriod();
        });

        clockBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          openPicker({
            title: pickerTitle,
            value: hiddenInput.value || '',
            onSelect: (hhmm) => {
              hiddenInput.value = hhmm || '';
              syncFromValue(hhmm);
              if (typeof onCommit === 'function') onCommit(hhmm || '');
            },
          });
        });

        syncFromValue(hiddenInput.value);
        wrap._syncFromValue = syncFromValue;
        return wrap;
      };
      window.__enhanceInlineClockField = enhanceInlineClockField;

      // 1. Main Timer "Or End At (Clock)"
      if (targetEndClockBtn && el.targetEndClockInput) {
        enhanceInlineClockField(targetEndClockBtn, el.targetEndClockInput, 'SELECT END TIME', (hhmm) => {
          el.targetEndClockInput.value = hhmm;
          el.targetEndClockInput.dispatchEvent(new Event('change'));
        });
      }

      // 2. Step 2 "Finish by"
      const newTaskDueBtn = document.getElementById('newTaskDueBtn');
      if (newTaskDueBtn && el.newTaskDueInput) {
        enhanceInlineClockField(newTaskDueBtn, el.newTaskDueInput, 'SELECT DEADLINE', (hhmm) => {
          el.newTaskDueInput.value = hhmm;
        });
      }

      // 3. Live Tasks Popover "By"
      const liveNewTaskDueBtn = document.getElementById('liveNewTaskDueBtn');
      if (liveNewTaskDueBtn && el.liveNewTaskDue) {
        enhanceInlineClockField(liveNewTaskDueBtn, el.liveNewTaskDue, 'SELECT DEADLINE', (hhmm) => {
          el.liveNewTaskDue.value = hhmm;
        });
      }
    })();

    el.milestoneCuesToggle.addEventListener('change', () => {
      state.milestoneCues = el.milestoneCuesToggle.checked;
      saveSettings();
    });

          if (el.annTargetTotalBtn && el.annTargetDeadlineBtn) {
      const syncAnnounceTargetUI = (target) => {
        const isDeadline = target === 'deadline';
        el.annTargetTotalBtn.classList.toggle('active', !isDeadline);
        el.annTargetTotalBtn.setAttribute('aria-selected', String(!isDeadline));
        el.annTargetDeadlineBtn.classList.toggle('active', isDeadline);
        el.annTargetDeadlineBtn.setAttribute('aria-selected', String(isDeadline));
      };
      const applyAnnounceTarget = (target) => {
        state.announceTarget = target;
        saveSettings();
        if (state.status !== 'idle') {
          state.nextTimeAnnounceMs = computeNextAlignedAnnounceMs(getCurrentElapsedMs());
          saveActiveSessionSnapshot();
        }
        syncAnnounceTargetUI(target);
        prefetchUpcomingFocusAnnouncements();
      };
      syncAnnounceTargetUI(state.announceTarget);
      el.annTargetTotalBtn.addEventListener('click', () => applyAnnounceTarget('total'));
      el.annTargetDeadlineBtn.addEventListener('click', () => applyAnnounceTarget('deadline'));
    }

    // History modal
    el.openHistoryBtn.addEventListener('click', () => {
      renderHistoryModal();
      el.historyModal.classList.remove('hidden');
    });
    el.closeHistoryBtn.addEventListener('click', () => el.historyModal.classList.add('hidden'));
    el.clearAllHistoryBtn.addEventListener('click', () => {
      if (!confirm(`Delete all ${state.history.length} sessions? This cannot be undone.`)) return;
      state.history = [];
      saveHistory();
      renderHistoryModal();
    });

    // Step 1 <-> Step 2
    if (el.quickStartTimerBtn) {
      el.quickStartTimerBtn.addEventListener('click', () => {
        if (!validateAndSaveStep1({ requireAnnouncements: false })) return;
        openStartConfirmModal();
      });
    }
    el.goToTasksBtn.addEventListener('click', () => {
      if (!validateAndSaveStep1()) return;
      setView('step2');
      el.newTaskInput.focus();
    });
    el.backToTimerBtn.addEventListener('click', () => setView('step1'));
    el.backStepBtn.addEventListener('click', () => setView('step1'));
    el.step1Breadcrumb.addEventListener('click', () => setView('step1'));

    // Voice mode toggle (spoken announcements ON/OFF)
    const announceCheckboxMap = [
      ['annIncRemaining', 'remaining'],
      ['annIncElapsed', 'elapsed'],
      ['annIncCurrentTask', 'currentTask'],
      ['annIncTaskCount', 'taskCount'],
      ['annIncDeadline', 'nextDeadline'],
      ['annIncClockTime', 'clockTime'],
    ];
    announceCheckboxMap.forEach(([elKey, itemKey]) => {
      const cb = el[elKey];
      if (!cb) return;
      cb.checked = Boolean(state.announceItems && state.announceItems[itemKey]);
      cb.addEventListener('change', () => {
        state.announceItems = { ...(state.announceItems || {}), [itemKey]: cb.checked };
        saveSettings();
        prefetchUpcomingFocusAnnouncements();
      });
    });

    const quietModeBtnEl = document.getElementById('quietModeBtn');
    if (quietModeBtnEl) {
      quietModeBtnEl.addEventListener('click', () => toggleQuietMode());
    }
    try {
      state.quietMode = localStorage.getItem('focuskeep_quiet_mode') === '1';
    } catch (_) {
      state.quietMode = false;
    }
    if (state.quietMode) {
      state.micMode = false;
      state.voiceMode = false;
      if (typeof updateMicModeUI === 'function') updateMicModeUI();
      if (typeof updateVoiceModeUI === 'function') updateVoiceModeUI();
    }
    updateQuietModeUI();

    el.voiceModeBtn.addEventListener('click', () => {
      state.voiceMode = !state.voiceMode;
      saveSettings();
      updateVoiceModeUI();
      if (!state.voiceMode) {
        stopSpeaking({ clearQueue: true });
        requestNotificationPermissionIfNeeded();
        showToast('Voice announcements OFF. On-screen and desktop notifications enabled.', '🔇');
      } else {
        showToast('Voice announcements ON.', '🔊');
        prefetchUpcomingFocusAnnouncements();
      }
    });

    // Independent Mic mode toggle (Hey Noel listening ON/OFF)
    el.micModeBtn.addEventListener('click', () => {
      state.micMode = !state.micMode;
      saveSettings();
      updateMicModeUI();
      if (!state.micMode) {
        resetNoelSession();
        stopVadMonitor();
        setNoelBox('', false);
        el.cmdConfirmListenBar.classList.add('hidden');
        el.allDoneListenBar.classList.add('hidden');
        el.intervalVoiceListenBar.classList.add('hidden');
        showToast('Mic is OFF. Jerry will not listen until you turn it back on.', '🎙️');
      } else {
        showToast('Mic is ON. Say "Hey Jerry" anytime.', '🎙️');
        if (state.view === 'focus') {
          setNoelBox('Start with "Hey Jerry"', false);
          startVadMonitor();
        }
        if (state.cmdConfirmOpen) {
          startYesNoRecognition(
            el.cmdConfirmListenBar,
            el.cmdConfirmListenStatus,
            () => state.cmdConfirmOpen,
            (isYes) => {
              stopSpeaking({ clearQueue: false });
              resolveCmdConfirm(isYes, false);
            }
          );
        } else if (state.intervalWizardOpen) {
          el.intervalVoiceListenBar.classList.remove('hidden');
          startIntervalValueRecognition();
        } else if (state.allDoneOpen) {
          el.allDoneListenBar.classList.remove('hidden');
          startStopOrContinueRecognition();
        }
      }
    });

    // Popover 1: Live Tasks Manager
    el.liveTasksBtn.addEventListener('click', () => {
      const willOpen = el.liveTasksPopover.classList.contains('hidden');
      closeAllPopovers();
      if (willOpen) {
        renderLiveTaskList();
        el.liveTasksPopover.classList.remove('hidden');
      }
    });
    el.closeLiveTasksPopover.addEventListener('click', () => el.liveTasksPopover.classList.add('hidden'));
    el.liveAddTaskForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const est = el.liveNewTaskEst ? parseInt(el.liveNewTaskEst.value, 10) : null;
      const due = el.liveNewTaskDue ? (el.liveNewTaskDue.value || '').trim() : null;
      const desc = el.liveNewTaskNoteInput ? el.liveNewTaskNoteInput.value : '';
      if (addTask(el.liveNewTaskInput.value, est > 0 ? est : null, due || null, desc)) {
        el.liveNewTaskInput.value = '';
        if (el.liveNewTaskEst) el.liveNewTaskEst.value = '';
        if (el.liveNewTaskDue) el.liveNewTaskDue.value = '';
        if (el.liveNewTaskNoteInput) el.liveNewTaskNoteInput.value = '';
        if (el.liveNewTaskNoteWrap) el.liveNewTaskNoteWrap.classList.add('hidden');
        if (el.liveNewTaskNoteBtn) {
          el.liveNewTaskNoteBtn.classList.remove('has-note');
          el.liveNewTaskNoteBtn.setAttribute('aria-expanded', 'false');
        }
        const liveDueDisp = document.getElementById('liveNewTaskDueDisplay');
        if (liveDueDisp) {
          liveDueDisp.textContent = '';
          liveDueDisp.classList.add('is-placeholder');
        }
        el.liveNewTaskInput.focus();
      }
    });

    if (el.liveNewTaskNoteBtn && el.liveNewTaskNoteWrap && el.liveNewTaskNoteInput) {
      el.liveNewTaskNoteBtn.addEventListener('click', () => {
        const willOpen = el.liveNewTaskNoteWrap.classList.contains('hidden');
        el.liveNewTaskNoteWrap.classList.toggle('hidden', !willOpen);
        el.liveNewTaskNoteBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        if (willOpen) el.liveNewTaskNoteInput.focus();
      });
      el.liveNewTaskNoteInput.addEventListener('input', () => {
        el.liveNewTaskNoteBtn.classList.toggle('has-note', Boolean(el.liveNewTaskNoteInput.value.trim()));
      });
    }

    // Popover 2: Live Timer Controls (Interval, Add Time, Snooze)
    el.intervalsSettingsBtn.addEventListener('click', () => {
      const willOpen = el.intervalsPopover.classList.contains('hidden');
      closeAllPopovers();
      if (willOpen) {
        setHmsInputs(el.liveTimeIntHours, el.liveTimeIntMinutes, el.liveTimeIntSeconds, state.timeIntervalSeconds);
        updateSnoozeUI();
        el.intervalsPopover.classList.remove('hidden');
      }
    });
    el.closeIntervalsPopover.addEventListener('click', () => el.intervalsPopover.classList.add('hidden'));

    el.saveLiveIntervalsBtn.addEventListener('click', () => {
      const newSec = getHmsSeconds(el.liveTimeIntHours, el.liveTimeIntMinutes, el.liveTimeIntSeconds);
      if (newSec <= 0) {
        showToast('Please enter an interval greater than 0 seconds.', '⚠️');
        return;
      }
      el.intervalsPopover.classList.add('hidden');
      applyLiveIntervalUpdate(newSec, { speak: false });
    });

    let adjustClockFieldWrap = null;
    if (el.adjustEndClockBtn && el.adjustEndClockInput && typeof window.__enhanceInlineClockField === 'function') {
      adjustClockFieldWrap = window.__enhanceInlineClockField(
        el.adjustEndClockBtn,
        el.adjustEndClockInput,
        'SET END TIME',
        (hhmm) => {
          el.adjustEndClockInput.value = hhmm;
        }
      );
    }

    const updateAdjustEndDateDisplay = (dateKey) => {
      if (el.adjustEndDateInput) el.adjustEndDateInput.value = dateKey || '';
      if (el.adjustEndDateDisplay) el.adjustEndDateDisplay.textContent = formatEndDatePillLabel(dateKey);
    };
    if (el.adjustEndDateBtn) {
      el.adjustEndDateBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const curKey = (el.adjustEndDateInput && el.adjustEndDateInput.value) || getLocalDateKey(new Date());
        openDateCalendarPopover(el.adjustEndDateBtn, curKey, (pickedKey) => {
          updateAdjustEndDateDisplay(pickedKey);
        });
      });
    }

    if (el.adjustModeDurationBtn && el.adjustModeClockBtn && el.adjustDurationPanel && el.adjustClockPanel) {
      const setAdjustTab = (mode) => {
        const isClock = mode === 'clock';
        el.adjustModeDurationBtn.classList.toggle('active', !isClock);
        el.adjustModeDurationBtn.setAttribute('aria-selected', !isClock ? 'true' : 'false');
        el.adjustModeClockBtn.classList.toggle('active', isClock);
        el.adjustModeClockBtn.setAttribute('aria-selected', isClock ? 'true' : 'false');
        el.adjustDurationPanel.classList.toggle('hidden', isClock);
        el.adjustClockPanel.classList.toggle('hidden', !isClock);
        if (isClock && el.adjustEndClockInput) {
          const curEndMs =
            state.pinnedEndEpochMs > 0
              ? state.pinnedEndEpochMs
              : Date.now() + Math.max(0, state.totalMs - getCurrentElapsedMs());
          const d = new Date(curEndMs);
          const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
          el.adjustEndClockInput.value = hhmm;
          updateAdjustEndDateDisplay(getLocalDateKey(d));
          if (adjustClockFieldWrap && adjustClockFieldWrap._syncFromValue) {
            adjustClockFieldWrap._syncFromValue(hhmm);
          }
        }
      };
      el.adjustModeDurationBtn.addEventListener('click', () => setAdjustTab('duration'));
      el.adjustModeClockBtn.addEventListener('click', () => setAdjustTab('clock'));
    }

    if (el.applyAdjustClockBtn && el.adjustEndClockInput) {
      el.applyAdjustClockBtn.addEventListener('click', () => {
        const val = (el.adjustEndClockInput.value || '').trim();
        const dateKey = (el.adjustEndDateInput && el.adjustEndDateInput.value) || getLocalDateKey(new Date());
        const res = buildTargetEpochFromDateAndClock(dateKey, val, true);
        if (!res) {
          showToast('Please select a valid end time.', '⚠️');
          return;
        }
        if (res.isPast || !res.epochMs) {
          showToast('Selected date & time is in the past.', '⚠️');
          return;
        }
        updateAdjustEndDateDisplay(res.dateKey);
        const elapsedMs = getCurrentElapsedMs();
        const currentEndMs =
          state.status === 'running' && isClockBasedSession() && state.pinnedEndEpochMs > 0
            ? state.pinnedEndEpochMs
            : Date.now() + Math.max(0, state.totalMs - elapsedMs);
        const deltaSec = Math.round((res.epochMs - currentEndMs) / 1000);
        if (Math.abs(deltaSec) < 5) {
          showToast('Timer already ends at that time.', 'ℹ️');
          return;
        }
        el.intervalsPopover.classList.add('hidden');
        if (deltaSec > 0) {
          applyExtendTimer(deltaSec);
        } else {
          applyReduceTimer(Math.abs(deltaSec));
        }
        state.pinnedEndClock = val;
        state.pinnedEndEpochMs = res.epochMs;
        state.nextTimeAnnounceMs = computeNextAlignedAnnounceMs(getCurrentElapsedMs());
        updateFocusUI();
        updateSnoozeUI();
        saveActiveSessionSnapshot();
      });
    }

    if (el.applyReduceTimeBtn) {
      el.applyReduceTimeBtn.addEventListener('click', () => {
        const reduceSec = getHmsSeconds(el.addTimeHours, el.addTimeMinutes, el.addTimeSeconds);
        if (reduceSec <= 0) {
          showToast('Please enter a duration greater than 0 to reduce.', '⚠️');
          return;
        }
        el.intervalsPopover.classList.add('hidden');
        applyReduceTimer(reduceSec);
      });
    }

    el.applyAddTimeBtn.addEventListener('click', () => {
      const addSec = getHmsSeconds(el.addTimeHours, el.addTimeMinutes, el.addTimeSeconds);
      if (addSec <= 0) {
        showToast('Please enter a duration greater than 0 to add.', '⚠️');
        return;
      }
      el.intervalsPopover.classList.add('hidden');
      applyExtendTimer(addSec);
    });

    el.applySnoozeBtn.addEventListener('click', () => {
      const count = Math.max(1, parseInt(el.snoozeCountInput.value, 10) || 1);
      el.intervalsPopover.classList.add('hidden');
      applySnoozeCount(count, { speak: false });
    });

    el.unsnoozeAllBtn.addEventListener('click', () => {
      state.snoozedCount = 0;
      updateSnoozeUI();
      el.intervalsPopover.classList.add('hidden');
      showToast('All announcements unsnoozed.', '🔔');
    });

    // Popover 3: Voice Settings
    el.voiceSettingsBtn.addEventListener('click', () => {
      const willOpen = el.voiceSettingsPopover.classList.contains('hidden');
      closeAllPopovers();
      if (willOpen) {
        checkServerAiStatus();
        el.voiceSettingsPopover.classList.remove('hidden');
      }
    });
    if (el.glanceModeBtn) {
      el.glanceModeBtn.addEventListener('click', toggleGlanceMode);
    }
    window.addEventListener('beforeunload', () => {
      if (state.status !== 'idle') saveActiveSessionSnapshot();
    });
    window.addEventListener('pagehide', () => {
      if (state.status !== 'idle') saveActiveSessionSnapshot();
    });
    el.closeVoiceSettings.addEventListener('click', () => el.voiceSettingsPopover.classList.add('hidden'));

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && state.view === 'focus' && state.micMode) {
        if (state.vadAudioCtx && state.vadAudioCtx.state === 'suspended') {
          state.vadAudioCtx.resume().catch(() => { });
        }
        if (focusMusic.isPlaying && focusMusic.ctx && focusMusic.ctx.state === 'suspended') {
          focusMusic.ctx.resume().catch(() => { });
        }
        if (state.noelState === 'idle' && !anyModalOpen() && !state.isSpeaking && !state.recognitionActive) {
          startContinuousWakeListener();
        }
      }
    });

    // Escape key: save & close open inline editor first; if none open, close popovers
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('.modal-backdrop:not(.hidden)')) return;
      const openEditors = Array.from(
        document.querySelectorAll('.task-inline-time-editor:not(.hidden), .task-inline-or-editor:not(.hidden)')
      );
      if (openEditors.length > 0) {
        openEditors.forEach((openEd) => {
          if (typeof openEd._commitInlineTime === 'function') openEd._commitInlineTime();
          openEd.classList.add('hidden');
        });
        return;
      }
      closeAllPopovers();
    });

    // Close popovers on outside click (safe against in-popover re-renders that detach e.target)
    document.addEventListener('click', (e) => {
      if (!e.target || !document.contains(e.target)) return;
      if (e.target.closest && e.target.closest('.modal-backdrop')) return;
      const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
      const isInside = (node) => Boolean(node && (node.contains(e.target) || path.includes(node)));

      // If an inline task editor (time or OR) is open and user clicked elsewhere, auto-save & close ONLY that inline editor
      const clickedEditorTrigger =
        e.target.closest && e.target.closest('.edit-time, .edit-or, .task-time-pill.due, .task-time-pill.est-pill');
      if (!clickedEditorTrigger) {
        document
          .querySelectorAll('.task-inline-time-editor:not(.hidden), .task-inline-or-editor:not(.hidden)')
          .forEach((openEd) => {
            if (!isInside(openEd)) {
              if (typeof openEd._commitInlineTime === 'function') openEd._commitInlineTime();
              openEd.classList.add('hidden');
            }
          });
      }

      if (
        !el.liveTasksPopover.classList.contains('hidden') &&
        !isInside(el.liveTasksPopover) &&
        !isInside(el.liveTasksBtn)
      ) {
        el.liveTasksPopover.classList.add('hidden');
      }
      if (
        !el.intervalsPopover.classList.contains('hidden') &&
        !isInside(el.intervalsPopover) &&
        !isInside(el.intervalsSettingsBtn)
      ) {
        el.intervalsPopover.classList.add('hidden');
      }
      if (
        !el.voiceSettingsPopover.classList.contains('hidden') &&
        !el.voiceSettingsPopover.contains(e.target) &&
        !el.voiceSettingsBtn.contains(e.target)
      ) {
        el.voiceSettingsPopover.classList.add('hidden');
      }
      if (
        el.focusMusicPopover &&
        el.focusMusicBtn &&
        !el.focusMusicPopover.classList.contains('hidden') &&
        !el.focusMusicPopover.contains(e.target) &&
        !el.focusMusicBtn.contains(e.target)
      ) {
        el.focusMusicPopover.classList.add('hidden');
      }
    });

    if (el.focusMusicBtn && el.focusMusicPopover) {
      el.focusMusicBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const willShow = el.focusMusicPopover.classList.contains('hidden');
        closeAllPopovers();
        if (willShow) {
          el.focusMusicPopover.classList.remove('hidden');
          updateFocusMusicUI();
        }
      });
    }
    if (el.closeFocusMusicPopover && el.focusMusicPopover) {
      el.closeFocusMusicPopover.addEventListener('click', () => {
        el.focusMusicPopover.classList.add('hidden');
      });
    }
    if (el.focusMusicToggle) {
      el.focusMusicToggle.addEventListener('change', () => {
        state.musicEnabled = el.focusMusicToggle.checked;
        updateFocusMusicUI();
        if (state.musicEnabled) {
          startFocusMusic();
          const preset = getActiveFocusPreset();
          showToast(`Focus Music ON: ${preset.name} (${preset.shortLabel}).`, '🎧');
        } else {
          stopFocusMusic(false);
          showToast('Focus Music OFF.', '🎧');
        }
      });
    }

    const musicPresetListEl = document.getElementById('musicPresetList');
    if (musicPresetListEl) {
      musicPresetListEl.addEventListener('click', (e) => {
        const card = e.target && e.target.closest ? e.target.closest('.music-preset-card[data-preset]') : null;
        if (!card) return;
        const presetKey = card.getAttribute('data-preset');
        if (!presetKey) return;
        applyFocusMusicPreset(presetKey);
      });
    }
    if (el.focusMusicVolume) {
      el.focusMusicVolume.addEventListener('input', () => {
        const val = Math.max(5, Math.min(100, Number(el.focusMusicVolume.value) || 35));
        state.musicVolume = val;
        if (el.focusMusicVolumeValue) el.focusMusicVolumeValue.textContent = `${val}%`;
        saveSettings();
        if (focusMusic.isPlaying && focusMusic.ctx && focusMusic.masterGain) {
          focusMusic.masterGain.gain.setTargetAtTime(musicVolumeToGain(val), focusMusic.ctx.currentTime, 0.06);
        }
      });
    }

    el.userNameInput.addEventListener('input', () => {
      state.userName = el.userNameInput.value.trim();
      saveSettings();
      prefetchSpeech(getWakeGreetingText());
    });

    if (el.voiceSelect) {
      el.voiceSelect.value = state.voiceName;
      el.voiceSelect.addEventListener('change', () => {
        state.voiceName = el.voiceSelect.value;
        saveSettings();
        prefetchUpcomingFocusAnnouncements();
      });
    }

    el.voiceRate.addEventListener('input', () => {
      state.voiceRate = parseInt(el.voiceRate.value, 10) || 0;
      el.voiceRateValue.textContent = `${(1 + state.voiceRate / 100).toFixed(2)}x`;
      saveSettings();
      prefetchUpcomingFocusAnnouncements();
    });

    if (el.voicePitch) {
      el.voicePitch.value = String(state.voicePitch);
      if (el.voicePitchValue) el.voicePitchValue.textContent = `${state.voicePitch >= 0 ? '+' : ''}${state.voicePitch} Hz`;
      el.voicePitch.addEventListener('input', () => {
        state.voicePitch = parseInt(el.voicePitch.value, 10) || 0;
        if (el.voicePitchValue) el.voicePitchValue.textContent = `${state.voicePitch >= 0 ? '+' : ''}${state.voicePitch} Hz`;
        saveSettings();
        prefetchUpcomingFocusAnnouncements();
      });
    }

    if (el.micSensitivity) {
      el.micSensitivity.value = String(state.micSensitivity);
      if (el.micSensitivityValue) el.micSensitivityValue.textContent = String(state.micSensitivity);
      el.micSensitivity.addEventListener('input', () => {
        state.micSensitivity = parseInt(el.micSensitivity.value, 10) || 5;
        if (el.micSensitivityValue) el.micSensitivityValue.textContent = String(state.micSensitivity);
        saveSettings();
      });
    }

    if (el.chimesEnabled) {
      if (el.pauseAnnounceIntervalMin) {
        el.pauseAnnounceIntervalMin.value = String(Math.round((state.pauseAnnounceIntervalSec ?? 60) / 60));
        el.pauseAnnounceIntervalMin.addEventListener('change', () => {
          const mins = Math.max(0, Math.min(60, parseInt(el.pauseAnnounceIntervalMin.value, 10) || 0));
          el.pauseAnnounceIntervalMin.value = String(mins);
          state.pauseAnnounceIntervalSec = mins * 60;
          saveSettings();
        });
      }
      el.chimesEnabled.checked = state.chimesEnabled;
      el.chimesEnabled.addEventListener('change', () => {
        state.chimesEnabled = el.chimesEnabled.checked;
        saveSettings();
        if (state.chimesEnabled) playSoftChime('confirm');
      });
    }

    if (el.annTargetTotalBtn && el.annTargetDeadlineBtn) {
      const syncAnnounceTargetUI = (target) => {
        const isDeadline = target === 'deadline';
        el.annTargetTotalBtn.classList.toggle('active', !isDeadline);
        el.annTargetTotalBtn.setAttribute('aria-selected', String(!isDeadline));
        el.annTargetDeadlineBtn.classList.toggle('active', isDeadline);
        el.annTargetDeadlineBtn.setAttribute('aria-selected', String(isDeadline));
      };
      const applyAnnounceTarget = (target) => {
        state.announceTarget = target;
        saveSettings();
        if (state.status !== 'idle') {
          state.nextTimeAnnounceMs = computeNextAlignedAnnounceMs(getCurrentElapsedMs());
          saveActiveSessionSnapshot();
        }
        syncAnnounceTargetUI(target);
        prefetchUpcomingFocusAnnouncements();
      };
      syncAnnounceTargetUI(state.announceTarget);
      el.annTargetTotalBtn.addEventListener('click', () => applyAnnounceTarget('total'));
      el.annTargetDeadlineBtn.addEventListener('click', () => applyAnnounceTarget('deadline'));
    }

    if (el.whisperSttToggle) {
      el.whisperSttToggle.checked = state.useWhisperStt;
      el.whisperSttToggle.addEventListener('change', () => {
        state.useWhisperStt = el.whisperSttToggle.checked && state.whisperAvailable;
        saveSettings();
      });
    }

    // Toggle mic ON/OFF when clicking the transcript pill
    if (el.noelTranscriptBox) {
      const toggleMicFromPill = () => {
        if (state.view !== 'focus' || anyModalOpen()) return;
        if (state.noelState !== 'idle') {
          resetNoelSession();
          return;
        }
        if (!state.micMode) {
          state.micMode = true;
          saveSettings();
          updateMicModeUI();
        }
        if (state.isSpeaking) stopSpeaking({ clearQueue: true });
        playSoftChime('listen');
        enterNoelActiveListening('initial', false);
      };
      el.noelTranscriptBox.addEventListener('click', toggleMicFromPill);
      el.noelTranscriptBox.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggleMicFromPill();
        }
      });
    }

    document.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape' && state.view === 'focus' && state.isSpeaking) {
        stopSpeaking({ clearQueue: true });
        if (state.micMode && !anyModalOpen()) {
          playSoftChime('listen');
          enterNoelActiveListening('initial', false);
        }
      }
    });

    el.testVoiceBtn.addEventListener('click', () => {
      const wasOff = !state.voiceMode;
      if (wasOff) state.voiceMode = true;
      speakText('Hi, I am Jerry. Whenever you need anything during your focus session, just say Hey Jerry.', {
        interrupt: true,
      }).finally(() => {
        if (wasOff) state.voiceMode = false;
      });
    });

    el.saveAiKeyBtn.addEventListener('click', () => {
      state.geminiApiKey = el.geminiApiKeyInput.value.trim();
      if (state.geminiApiKey) {
        localStorage.setItem(STORAGE_KEYS.aiKey, state.geminiApiKey);
        showToast('Jerry AI Brain connected! You can now speak completely naturally.', '✨');
      } else {
        localStorage.removeItem(STORAGE_KEYS.aiKey);
        showToast('Gemini API key cleared. Jerry is using Local Mode.', 'ℹ️');
      }
      updateAiBrainUI();
    });

    if (el.newTaskDueDateBtn && el.newTaskDueDateInput) {
      el.newTaskDueDateBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const curKey = el.newTaskDueDateInput.value || getLocalDateKey(new Date());
        const mainEndMs = getMainDeadlineEpochMs();
        const maxKey = mainEndMs ? getLocalDateKey(new Date(mainEndMs)) : '';
        openDateCalendarPopover(el.newTaskDueDateBtn, curKey, (pickedKey) => {
          const curDue = el.newTaskDueInput ? (el.newTaskDueInput.value || '').trim() : '';
          if (curDue && isDueByInPast(curDue, pickedKey)) {
            showToast(`Deadline ${formatDueByDisplay(curDue, pickedKey)} is in the past. Please pick a valid date/time.`, '⚠️');
            return;
          }
          if (curDue && isDueByAfterMainDeadline(curDue, pickedKey)) {
            showToast(`Deadline ${formatDueByDisplay(curDue, pickedKey)} is after the main timer ends. Please pick an earlier date/time.`, '⚠️');
            return;
          }
          el.newTaskDueDateInput.value = pickedKey;
          if (el.newTaskDueDateDisplay) el.newTaskDueDateDisplay.textContent = formatEndDatePillLabel(pickedKey);
        }, maxKey);
      });
    }

    // Step 2 Task Form
    el.addTaskForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const est = el.newTaskEstInput ? parseInt(el.newTaskEstInput.value, 10) : null;
      const due = el.newTaskDueInput ? (el.newTaskDueInput.value || '').trim() : null;
      const dueDate = el.newTaskDueDateInput ? (el.newTaskDueDateInput.value || '').trim() : null;
      const desc = el.newTaskNoteInput ? el.newTaskNoteInput.value : '';
      if (addTask(el.newTaskInput.value, est > 0 ? est : null, due || null, desc, dueDate || null)) {
        el.newTaskInput.value = '';
        if (el.newTaskEstInput) el.newTaskEstInput.value = '';
        if (el.newTaskDueInput) el.newTaskDueInput.value = '';
        if (el.newTaskDueDateInput) el.newTaskDueDateInput.value = '';
        if (el.newTaskDueDateDisplay) el.newTaskDueDateDisplay.textContent = 'Today';
        if (el.newTaskNoteInput) el.newTaskNoteInput.value = '';
        if (el.newTaskNoteWrap) el.newTaskNoteWrap.classList.add('hidden');
        if (el.newTaskNoteBtn) {
          el.newTaskNoteBtn.classList.remove('has-note');
          el.newTaskNoteBtn.setAttribute('aria-expanded', 'false');
        }
        const newDueDisp = document.getElementById('newTaskDueDisplay');
        if (newDueDisp) {
          newDueDisp.textContent = '';
          newDueDisp.classList.add('is-placeholder');
        }
        el.newTaskInput.focus();
      }
    });

    if (el.newTaskInput && el.newTaskNoteWrap && el.newTaskNoteBtn && el.newTaskNoteInput) {
      el.newTaskInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && e.shiftKey) {
          e.preventDefault();
          el.newTaskNoteWrap.classList.remove('hidden');
          el.newTaskNoteBtn.setAttribute('aria-expanded', 'true');
          el.newTaskNoteInput.focus();
        }
      });
    }

    if (el.newTaskNoteBtn && el.newTaskNoteWrap && el.newTaskNoteInput) {
      el.newTaskNoteBtn.addEventListener('click', () => {
        const willOpen = el.newTaskNoteWrap.classList.contains('hidden');
        el.newTaskNoteWrap.classList.toggle('hidden', !willOpen);
        el.newTaskNoteBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        if (willOpen) el.newTaskNoteInput.focus();
      });
      el.newTaskNoteInput.addEventListener('input', () => {
        el.newTaskNoteBtn.classList.toggle('has-note', Boolean(el.newTaskNoteInput.value.trim()));
      });
    }

    if (el.activeTaskNoteBtn) {
      el.activeTaskNoteBtn.addEventListener('click', () => {
        const active = getCurrentActiveTask();
        if (active) openTaskNoteModal(active.id);
      });
    }

    const taskNoteModal = document.getElementById('taskNoteModal');
    const closeTaskNoteModalBtn = document.getElementById('closeTaskNoteModalBtn');
    const taskNoteCancelBtn = document.getElementById('taskNoteCancelBtn');
    const taskNoteClearBtn = document.getElementById('taskNoteClearBtn');
    const taskNoteModalTextarea = document.getElementById('taskNoteModalTextarea');

    if (closeTaskNoteModalBtn) closeTaskNoteModalBtn.addEventListener('click', closeTaskNoteModal);
    if (taskNoteCancelBtn) taskNoteCancelBtn.addEventListener('click', closeTaskNoteModal);
    if (taskNoteClearBtn && taskNoteModalTextarea) {
      taskNoteClearBtn.addEventListener('click', () => {
        taskNoteModalTextarea.value = '';
        persistActiveTaskNote();
        taskNoteModalTextarea.focus();
      });
    }
    const taskNoteModalTitleInput = document.getElementById('taskNoteModalTitleInput');
    if (taskNoteModalTitleInput) {
      taskNoteModalTitleInput.addEventListener('input', () => {
        persistActiveTaskNote();
      });
      taskNoteModalTitleInput.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          closeTaskNoteModal();
        }
      });
    }
    if (taskNoteModalTextarea) {
      taskNoteModalTextarea.addEventListener('input', () => {
        persistActiveTaskNote();
      });
      taskNoteModalTextarea.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          closeTaskNoteModal();
        }
      });
    }
    if (taskNoteModal) {
      taskNoteModal.addEventListener('click', (e) => {
        if (e.target === taskNoteModal && taskNoteModal._backdropDown) closeTaskNoteModal();
        taskNoteModal._backdropDown = false;
      });
      taskNoteModal.addEventListener('mousedown', (e) => {
        taskNoteModal._backdropDown = e.target === taskNoteModal;
      });
    }

    if (el.sortByDeadlineBtn) {
      el.sortByDeadlineBtn.addEventListener('click', () => {
        state.tasks.sort((a, b) => {
          if (a.completed !== b.completed) return a.completed ? 1 : -1;
          const da = a.dueBy ? getDueByEpochMs(a.dueBy) : Infinity;
          const db = b.dueBy ? getDueByEpochMs(b.dueBy) : Infinity;
          return (da || Infinity) - (db || Infinity);
        });
        saveTasks();
        renderTasks();
        renderLiveTaskList();
        triggerPulseFeedback(el.taskList);
        showToast('Tasks sorted by earliest clock deadline!', '🕒');
      });
    }

    if (el.planViewBarBtn) {
      el.planViewBarBtn.addEventListener('click', () => {
        state.planViewMode = 'bar';
        saveSettings();
        updatePlanViewToggleUI();
        renderTasks();
      });
    }
    if (el.planViewCalBtn) {
      el.planViewCalBtn.addEventListener('click', () => {
        state.planViewMode = 'calendar';
        saveSettings();
        updatePlanViewToggleUI();
        renderTasks();
      });
    }

    if (el.matchTimerToTasksBtn) {
      el.matchTimerToTasksBtn.addEventListener('click', () => {
        const sched = computeTaskSchedule();
        const totalSec = Math.max(60, Math.round(sched.totalEstRemainingMs / 1000));
        state.totalSeconds = totalSec;
        setHmsInputs(el.totalHoursInput, el.totalMinutesInput, el.totalSecondsInput, totalSec);
        updateLiveClockAndEndTime();
        updateStep2Recap();
        updateStep2PlanBar();
        triggerPulseFeedback(el.taskPlanBar);
        showToast(`Main timer matched to ${formatEstMinutes(Math.round(totalSec / 60))}!`, '⏱️');
      });
    }

    el.clearCompletedBtn.addEventListener('click', () => {
      const completedCount = state.tasks.filter((t) => t.completed).length;
      if (!completedCount) return;
      if (!confirm(`Clear ${completedCount} completed ${completedCount === 1 ? 'task' : 'tasks'}?`)) return;
      state.tasks = state.tasks.filter((t) => !t.completed);
      saveTasks();
      renderTasks();
    });

    // Focus Screen Controls
    const startConfirmModal = document.getElementById('startConfirmModal');
    const startConfirmSummary = document.getElementById('startConfirmSummary');
    const startConfirmStats = document.getElementById('startConfirmStats');
    const startConfirmNoBtn = document.getElementById('startConfirmNoBtn');
    const startConfirmYesBtn = document.getElementById('startConfirmYesBtn');

    function openStartConfirmModal() {
      if (!startConfirmModal || !startConfirmNoBtn || !startConfirmYesBtn) {
        startTimer();
        return;
      }
        const remainingCount = state.tasks.filter((t) => !t.completed).length;
        const endDate =
          state.pinnedEndEpochMs > 0
            ? new Date(state.pinnedEndEpochMs)
            : new Date(Date.now() + (state.totalSeconds || 0) * 1000);
        const endStr = formatTimeInZone(endDate, state.timezone, false);
        const durStr = formatHms(state.totalSeconds);
        if (startConfirmSummary) {
          startConfirmSummary.textContent = 'Review your session details before starting.';
        }
        if (startConfirmStats) {
          const stats = [
            { label: 'Duration', value: durStr },
            { label: 'Ends at', value: endStr },
          ];
          if (remainingCount > 0) {
            stats.push({ label: 'Tasks', value: `${remainingCount}` });
          }
          startConfirmStats.innerHTML = stats
            .map(
              (s) => `
              <div class="start-confirm-stat">
                <span class="start-confirm-stat-label">${escapeHtml(s.label)}</span>
                <span class="start-confirm-stat-value">${escapeHtml(s.value)}</span>
              </div>`
            )
            .join('');
        }
        startConfirmModal.classList.remove('hidden');
    }

    if (startConfirmModal && startConfirmNoBtn && startConfirmYesBtn) {
      el.startTimerBtn.addEventListener('click', () => {
        const remainingCount = state.tasks.filter((t) => !t.completed).length;
        if (remainingCount === 0) {
          showToast('Please add at least one task before starting a task timer.', '⚠️');
          return;
        }
        if ((state.timeIntervalSeconds || 0) <= 0) {
          showToast('Please set a time update interval greater than 0 for a task timer.', '⚠️');
          return;
        }
        openStartConfirmModal();
      });
      startConfirmNoBtn.addEventListener('click', () => startConfirmModal.classList.add('hidden'));
      startConfirmModal.addEventListener('click', (e) => {
        if (e.target === startConfirmModal) startConfirmModal.classList.add('hidden');
      });
      startConfirmYesBtn.addEventListener('click', () => {
        startConfirmModal.classList.add('hidden');
        startTimer();
      });
    } else {
      el.startTimerBtn.addEventListener('click', startTimer);
    }
    el.pauseTimerBtn.addEventListener('click', () => pauseTimer(true));
    const timedPauseMenu = document.getElementById('timedPauseMenu');
    const tpSetSection = document.getElementById('tpSetSection');
    const tpAdjustSection = document.getElementById('tpAdjustSection');
    const tpAdjustTitle = document.getElementById('tpAdjustTitle');
    const timedPauseCustomMin = document.getElementById('timedPauseCustomMin');
    const timedPauseCustomBtn = document.getElementById('timedPauseCustomBtn');
    const tpAdjustCustomMin = document.getElementById('tpAdjustCustomMin');
    const tpAdjustAddBtn = document.getElementById('tpAdjustAddBtn');
    const tpAdjustSubBtn = document.getElementById('tpAdjustSubBtn');
    if (timedPauseMenu) {
      const openTimedPauseContextMenu = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const isTimedPaused = state.status === 'paused' && state.timedPauseEndMs > Date.now() + 1000;
        if (tpSetSection && tpAdjustSection) {
          tpSetSection.classList.toggle('hidden', isTimedPaused);
          tpAdjustSection.classList.toggle('hidden', !isTimedPaused);
        }
        if (isTimedPaused && tpAdjustTitle) {
          const remMs = Math.max(0, state.timedPauseEndMs - Date.now());
          tpAdjustTitle.textContent = `Adjust pause (${formatClock(remMs)} left)`;
        }
        timedPauseMenu.classList.remove('hidden');
        if (isTimedPaused && tpAdjustCustomMin) tpAdjustCustomMin.focus();
        else if (!isTimedPaused && timedPauseCustomMin) timedPauseCustomMin.focus();
      };
      el.pauseTimerBtn.addEventListener('contextmenu', openTimedPauseContextMenu);
      el.resumeTimerBtn.addEventListener('contextmenu', openTimedPauseContextMenu);
      const submitCustomPause = () => {
        const mins = parseInt((timedPauseCustomMin && timedPauseCustomMin.value) || '0', 10);
        if (mins > 0) {
          timedPauseMenu.classList.add('hidden');
          timedPauseCustomMin.value = '';
          applyTimedPause(mins * 60);
        }
      };
      const submitAdjustPause = (sign) => {
        const mins = Math.abs(parseInt((tpAdjustCustomMin && tpAdjustCustomMin.value) || '0', 10));
        if (mins > 0) {
          timedPauseMenu.classList.add('hidden');
          tpAdjustCustomMin.value = '';
          adjustTimedPause(sign * mins * 60);
        }
      };
      if (timedPauseCustomBtn) timedPauseCustomBtn.addEventListener('click', submitCustomPause);
      if (tpAdjustAddBtn) tpAdjustAddBtn.addEventListener('click', () => submitAdjustPause(1));
      if (tpAdjustSubBtn) tpAdjustSubBtn.addEventListener('click', () => submitAdjustPause(-1));
      if (timedPauseCustomMin) {
        timedPauseCustomMin.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            submitCustomPause();
          } else if (e.key === 'Escape') {
            timedPauseMenu.classList.add('hidden');
          }
        });
      }
      if (tpAdjustCustomMin) {
        tpAdjustCustomMin.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            submitAdjustPause(1);
          } else if (e.key === 'Escape') {
            timedPauseMenu.classList.add('hidden');
          }
        });
      }
      document.addEventListener('click', (e) => {
        if (!timedPauseMenu.classList.contains('hidden') && !e.target.closest('#pauseSplitWrap')) {
          timedPauseMenu.classList.add('hidden');
        }
      });
    }
    el.resumeTimerBtn.addEventListener('click', resumeTimer);
    el.endTimerBtn.addEventListener('click', () => {
      openCmdConfirmModal('end', 'End the timer now?', 'Do you want to end the timer now?');
    });
    if (el.focusTimelineTracks) {
      const parSec = document.getElementById('liveParallelSection');
      if (parSec) {
        parSec.addEventListener('dragover', (e) => {
          e.preventDefault();
          parSec.classList.add('is-drag-over');
        });
        parSec.addEventListener('dragleave', () => {
          parSec.classList.remove('is-drag-over');
        });
        parSec.addEventListener('drop', (e) => {
          e.preventDefault();
          parSec.classList.remove('is-drag-over');
          const taskId = e.dataTransfer ? e.dataTransfer.getData('text/plain') : '';
          if (taskId) startParallelTask(taskId);
        });
      }
      document.addEventListener('keydown', (e) => {
        if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable)) return;
        if (e.code === 'Space' && state.view === 'focus' && !anyModalOpen()) {
          e.preventDefault();
          if (state.status === 'running') pauseTimer(true);
          else if (state.status === 'paused') resumeTimer();
        } else if ((e.key === 'n' || e.key === 'N') && state.view === 'focus' && !anyModalOpen()) {
          e.preventDefault();
          if (typeof openMainNoteModal === 'function') openMainNoteModal();
        }
      });
      el.focusTimelineTracks.addEventListener('click', (e) => {
        const blockEl = e.target.closest('[data-block-type]');
        const existing = document.getElementById('hcalBlockPopover');
        if (existing) existing.remove();
        if (!blockEl) return;
        if (e.target.closest('button')) return;
        e.stopPropagation();
        const bType = blockEl.getAttribute('data-block-type') || 'Task';
        const bTitle = blockEl.getAttribute('data-block-title') || '';
        const bStart = parseInt(blockEl.getAttribute('data-block-start') || '0', 10);
        const bEnd = parseInt(blockEl.getAttribute('data-block-end') || '0', 10);
        const durMs = Math.max(0, bEnd - bStart);
        const mins = Math.max(1, Math.round(durMs / 60000));
        const verb = bType === 'Upcoming' ? 'planned' : (bType === 'Pause' ? 'paused' : 'consumed');
        const rangeStr = (bStart && bEnd)
          ? `${formatTimeInZone(new Date(bStart), state.timezone, false)} – ${formatTimeInZone(new Date(bEnd), state.timezone, false)}`
          : '';
        const pop = document.createElement('div');
        pop.id = 'hcalBlockPopover';
        pop.style.cssText = `position:fixed;left:${Math.min(window.innerWidth - 240, Math.max(12, e.clientX + 8))}px;top:${Math.min(window.innerHeight - 110, Math.max(12, e.clientY + 8))}px;z-index:9999;background:#fff;border:1px solid #d0d7de;border-radius:10px;padding:10px 12px;box-shadow:0 8px 24px rgba(0,0,0,0.14);font-size:12px;min-width:190px;max-width:250px;`;
        pop.innerHTML = `<div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#57606a;margin-bottom:3px;">${escapeHtml(bType)}</div><div style="font-weight:600;color:#1f2328;margin-bottom:4px;word-break:break-word;">${escapeHtml(bTitle)}</div><div style="color:#0969da;font-weight:600;">${mins}m ${verb}${rangeStr ? ` <span style="color:#57606a;font-weight:400;">(${escapeHtml(rangeStr)})</span>` : ''}</div>`;
        document.body.appendChild(pop);
        const closePop = (ev) => {
          if (!pop.contains(ev.target)) {
            pop.remove();
            document.removeEventListener('click', closePop);
          }
        };
        setTimeout(() => document.addEventListener('click', closePop), 0);
      });
    }

    // Tick current task directly on the focus screen!
    if (el.activeTaskNoteBtn) {
      el.activeTaskNoteBtn.addEventListener('click', () => {
        const active = getCurrentActiveTask();
        if (active) openTaskNoteModal(active.id);
      });
    }
    el.completeCurrentTaskCheckbox.addEventListener('change', () => {
      if (!el.completeCurrentTaskCheckbox.checked) return;
      const active = getCurrentActiveTask();
      if (active) {
        completeTaskById(active.id);
      }
    });

    // Modal 1: 10s Confirmation buttons
    el.cmdConfirmYesBtn.addEventListener('click', () => {
      stopSpeaking({ clearQueue: false });
      resolveCmdConfirm(true, false);
    });
    el.cmdConfirmNoBtn.addEventListener('click', () => {
      stopSpeaking({ clearQueue: false });
      resolveCmdConfirm(false, false);
    });

    // Modal 2: Interval Value Prompt buttons
    el.wizardApplyValueBtn.addEventListener('click', () => {
      const secs = getHmsSeconds(el.wizardHoursInput, el.wizardMinutesInput, el.wizardSecondsInput);
      handleIntervalValueProvided(secs);
    });
    el.wizardCancelBtn.addEventListener('click', () => cancelIntervalWizard(false));

    // Modal 3: All Tasks Done Choice buttons
    el.allDoneKeepBtn.addEventListener('click', () => resolveAllDoneChoice(false));
    el.allDoneStopBtn.addEventListener('click', () => resolveAllDoneChoice(true));

    // Modal 4: Summary 3-Button Flow (Not Enough Time / No Interest / End Here)
    el.notEnoughTimeBtn.addEventListener('click', () => {
      el.summaryModal.classList.add('hidden');
      stopSpeaking({ clearQueue: true });
      state.tasks = state.pendingRemainingTasks.map((t) => ({
        ...t,
        completed: false,
        startedAtEpochMs: null,
        isParallelRunner: false,
        spentMs: 0,
        workSpans: [],
      }));
      state.parallelTaskIds = [];
      state.pendingRemainingTasks = [];
      state.carriedOverMessage = `Carried over ${state.tasks.length} remaining ${state.tasks.length === 1 ? 'task' : 'tasks'
        }. Set your new timer to continue.`;
      saveTasks();
      resetStep1DurationInputs();
      setView('step1');
      showToast('Remaining tasks carried over. Set your new timer!', '⏱️');
      el.totalMinutesInput.focus();
      el.totalMinutesInput.select();
    });

    el.noInterestBtn.addEventListener('click', openReflectionModal);

    el.endHereBtn.addEventListener('click', () => {
      const remaining = state.pendingRemainingTasks || [];
      const pastDueTask = remaining.find((t) => !t.completed && t.dueBy && isDueByInPast(t.dueBy));
      if (pastDueTask) {
        showToast(
          `Task "${pastDueTask.title}" has a deadline (${formatDueByDisplay(pastDueTask.dueBy)}) that already passed. Update or clear it first.`,
          '⚠️'
        );
        return;
      }
      const afterMainTask = remaining.find((t) => !t.completed && t.dueBy && isDueByAfterMainDeadline(t.dueBy));
      if (afterMainTask) {
        showToast(
          `Task "${afterMainTask.title}" has a deadline (${formatDueByDisplay(afterMainTask.dueBy)}) after the main deadline (${formatMainDeadlineDisplay()}). Update or clear it first.`,
          '⚠️'
        );
        return;
      }
      el.summaryModal.classList.add('hidden');
      stopSpeaking({ clearQueue: true });
      state.tasks = [];
      state.pendingRemainingTasks = [];
      state.carriedOverMessage = '';
      saveTasks();
      resetStep1DurationInputs();
      setView('step1');
      showToast('Session ended. Set a new timer and add new tasks whenever you are ready!', '✨');
      el.totalMinutesInput.focus();
    });

    el.startFreshBtn.addEventListener('click', () => {
      const remaining = state.pendingRemainingTasks || [];
      const pastDueTask = remaining.find((t) => !t.completed && t.dueBy && isDueByInPast(t.dueBy));
      if (pastDueTask) {
        showToast(
          `Task "${pastDueTask.title}" has a deadline (${formatDueByDisplay(pastDueTask.dueBy)}) that already passed. Update or clear it first.`,
          '⚠️'
        );
        return;
      }
      const afterMainTask = remaining.find((t) => !t.completed && t.dueBy && isDueByAfterMainDeadline(t.dueBy));
      if (afterMainTask) {
        showToast(
          `Task "${afterMainTask.title}" has a deadline (${formatDueByDisplay(afterMainTask.dueBy)}) after the main deadline (${formatMainDeadlineDisplay()}). Update or clear it first.`,
          '⚠️'
        );
        return;
      }
      el.summaryModal.classList.add('hidden');
      stopSpeaking({ clearQueue: true });
      state.tasks = [];
      state.pendingRemainingTasks = [];
      state.carriedOverMessage = '';
      saveTasks();
      resetStep1DurationInputs();
      setView('step1');
      el.totalMinutesInput.focus();
    });

    // Modal 5: 5-Question Reflection Checklist
    el.reflectionModal.querySelectorAll('.yn-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.reflectionAnswers[btn.dataset.q] = btn.dataset.val;
        updateReflectionUI();
      });
    });

    el.cancelReflectionBtn.addEventListener('click', () => {
      el.reflectionModal.classList.add('hidden');
      el.summaryModal.classList.remove('hidden');
    });

    el.unlockTimerBtn.addEventListener('click', () => {
      state.currentReflectionNotes = {
        cue: el.cueInput.value.trim(),
        process: el.processInput.value.trim(),
        association: el.associationInput.value.trim(),
        impact: el.impactInput.value.trim(),
      };
      state.tasks = state.pendingRemainingTasks.map((t) => ({
        ...t,
        completed: false,
        startedAtEpochMs: null,
        isParallelRunner: false,
        spentMs: 0,
        workSpans: [],
      }));
      state.parallelTaskIds = [];
      if (state.history[0]) {
        state.history[0].reflection = { ...state.currentReflectionNotes };
        saveHistory();
      }
      el.reflectionModal.classList.add('hidden');
      el.summaryModal.classList.add('hidden');
      state.reflectionAnswers = { q1: null, q2: null, q3: null, q4: null, q5: null };
      updateReflectionUI();
      setView('step1');
    });
    el.micModeBtn.setAttribute('aria-pressed', String(state.micMode));
    el.micModeLabel.textContent = state.micMode ? 'Mic: ON' : 'Mic: OFF';
  }

  // =========================================================================
  // Multi-Screen Workflow: Web Worker Heartbeat, Wake Lock, Floating PiP,
  // Glance Mode & Dynamic Live Favicon
  // =========================================================================
  function startTimerLoop() {
    stopTimerLoop();
    if (typeof Worker !== 'undefined') {
      try {
        const workerCode = `
          let id = null;
          self.onmessage = (e) => {
            if (e.data === 'start') {
              clearInterval(id);
              id = setInterval(() => self.postMessage('tick'), 100);
            } else if (e.data === 'stop') {
              clearInterval(id);
              id = null;
            }
          };
        `;
        const blob = new Blob([workerCode], { type: 'application/javascript' });
        const url = URL.createObjectURL(blob);
        state.timerWorker = new Worker(url);
        URL.revokeObjectURL(url);
        state.timerWorker.onmessage = () => onTimerTick();
        state.timerWorker.postMessage('start');
        return;
      } catch (_err) {
        state.timerWorker = null;
      }
    }
    state.timerTickHandle = setInterval(onTimerTick, 100);
  }

  function stopTimerLoop() {
    if (state.timerWorker) {
      try {
        state.timerWorker.postMessage('stop');
        state.timerWorker.terminate();
      } catch (_err) { }
      state.timerWorker = null;
    }
    clearInterval(state.timerTickHandle);
    state.timerTickHandle = null;
  }

  function setServerKeepAwake(active) {
    fetch('/api/system/keepawake', {
      method: 'POST',
      body: JSON.stringify({ active: Boolean(active) }),
    }).catch(() => { });
  }

  async function requestWakeLock() {
    if (state.status !== 'running') return;
    // OS-level Windows keep-awake (keeps display awake even in PiP, other apps, or minimized browser)
    setServerKeepAwake(true);
    if (!('wakeLock' in navigator)) return;
    try {
      if (state.wakeLock) return;
      state.wakeLock = await navigator.wakeLock.request('screen');
      state.wakeLock.addEventListener('release', () => {
        state.wakeLock = null;
      });
    } catch (_err) {
      state.wakeLock = null;
    }
  }

  function releaseWakeLock() {
    setServerKeepAwake(false);
    if (!state.wakeLock) return;
    try {
      state.wakeLock.release();
    } catch (_err) { }
    state.wakeLock = null;
  }

  function updateLiveFavicon(pct, status, isListening) {
    const key = `${Math.round(pct / 2) * 2}|${status}|${isListening ? 1 : 0}`;
    if (state.lastFaviconKey === key) return;
    state.lastFaviconKey = key;

    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Background rounded square
    ctx.fillStyle = status === 'idle' ? '#FABC05' : '#181B22';
    ctx.beginPath();
    ctx.roundRect(4, 4, 56, 56, 14);
    ctx.fill();

    if (status === 'idle') {
      ctx.strokeStyle = '#202124';
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(32, 18);
      ctx.lineTo(32, 33);
      ctx.lineTo(42, 40);
      ctx.stroke();
    } else {
      // Track ring
      ctx.strokeStyle = 'rgba(255,255,255,0.18)';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.arc(32, 32, 21, 0, Math.PI * 2);
      ctx.stroke();

      // Progress arc
      const ringColor = isListening ? '#4285F4' : status === 'paused' ? '#FBBC04' : '#34A853';
      ctx.strokeStyle = ringColor;
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      const startAngle = -Math.PI / 2;
      const endAngle = startAngle + (Math.max(0, Math.min(100, pct)) / 100) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(32, 32, 21, startAngle, endAngle);
      ctx.stroke();

      // Center status dot
      ctx.fillStyle = ringColor;
      ctx.beginPath();
      ctx.arc(32, 32, 7, 0, Math.PI * 2);
      ctx.fill();
    }

    let link = document.querySelector("link[rel*='icon']");
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    link.type = 'image/png';
    link.href = canvas.toDataURL('image/png');
  }

  function toggleGlanceMode() {
    state.glanceMode = !state.glanceMode;
    document.body.classList.toggle('glance-mode', state.glanceMode);
    if (el.glanceModeBtn) {
      el.glanceModeBtn.classList.toggle('active', state.glanceMode);
      el.glanceModeBtn.setAttribute('aria-pressed', String(state.glanceMode));
    }
    showToast(state.glanceMode ? 'Glance Mode ON (low-glare second-monitor view)' : 'Glance Mode OFF', '🌙');
  }

  async function openPipMiniTimer() {
    if (state.pipWindow && !state.pipWindow.closed) {
      closePipMiniTimer();
      return;
    }

    let pipWin = null;
    if ('documentPictureInPicture' in window) {
      try {
        pipWin = await window.documentPictureInPicture.requestWindow({
          width: 300,
          height: 175,
        });
        try { pipWin.resizeTo(300, 175); } catch (_) {}
      } catch (_err) {
        pipWin = null;
      }
    }

    if (!pipWin) {
      pipWin = window.open('', 'FocusKeepMiniTimer', 'width=340,height=195,popup=yes');
      if (!pipWin) {
        showToast('Pop-up blocked. Allow pop-ups or use Chrome/Edge for Floating Mini-Timer.', '⚠️');
        return;
      }
    }

    state.pipWindow = pipWin;
    state.pipCompact = false;
    if (el.pipTimerBtn) el.pipTimerBtn.classList.add('active');

    pipWin.document.title = 'Focus Keep Mini';
    pipWin.document.head.innerHTML = `
      <style>
        * { box-sizing: border-box; margin: 0; padding: 0; font-family: 'Inter', 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif; }
        body {
          background: #ffffff;
          color: #202124;
          padding: 14px 16px 13px;
          display: flex;
          flex-direction: column;
          gap: 10px;
          height: 100vh;
          justify-content: space-between;
          overflow: hidden;
          user-select: none;
          position: relative;
          -webkit-font-smoothing: antialiased;
        }
        body::before {
          content: '';
          position: fixed;
          top: 0; left: 0; right: 0;
          height: 3px;
          background: #fbbc04;
          transition: background 0.25s ease;
        }
        body.state-listening::before { background: #1a73e8; }
        body.state-warn::before { background: #f59e0b; }
        body.state-listening { background: #f8fbff; }

        .top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
        .top-left { display: flex; align-items: center; gap: 7px; min-width: 0; }
        .status-row {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          font-size: 10.5px;
          font-weight: 700;
          color: #5f6368;
          background: #f1f3f4;
          padding: 3px 8px;
          border-radius: 999px;
          text-transform: uppercase;
          letter-spacing: 0.05em;
          white-space: nowrap;
        }
        .dot { width: 7px; height: 7px; border-radius: 50%; background: #188038; flex-shrink: 0; }
        .dot.paused { background: #f59e0b; }
        .dot.listening { background: #1a73e8; box-shadow: 0 0 0 3px rgba(26,115,232,0.22); }
        .jerry-pill { font-size: 11px; font-weight: 600; color: #1a73e8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 150px; }
        .compact-btn {
          flex: 0 0 auto;
          width: 26px;
          height: 24px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          border: 1px solid #e8eaed;
          background: #ffffff;
          color: #5f6368;
          border-radius: 7px;
          font-size: 11px;
          font-weight: 700;
          cursor: pointer;
          transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
        }
        .compact-btn:hover { background: #f1f3f4; color: #202124; border-color: #dadce0; }

        .mid-row { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
        .time {
          font-size: 36px;
          font-weight: 700;
          color: #202124;
          letter-spacing: -0.03em;
          line-height: 1;
          font-variant-numeric: tabular-nums;
        }
        .pct-pill {
          font-size: 11px;
          font-weight: 600;
          color: #5f6368;
          font-variant-numeric: tabular-nums;
        }

        .pip-task-seg:hover { background: rgba(251, 188, 4, 0.35) !important; outline: 1.5px solid #f59e0b; z-index: 2; }
        .bar-track { position: relative; height: 16px; background: #f1f3f4; border-radius: 0; overflow: visible; }
        .bar-fill { height: 100%; background: #fbbc04; width: 0%; border-radius: 0; transition: width 0.25s linear, background 0.25s ease; }
        .bar-fill.warn { background: #f59e0b; }
        .bar-fill.danger { background: #dc2626; }
        .bar-checkpoints { position: absolute; inset: 0; pointer-events: none; }
        .bar-cp-dot {
          position: absolute;
          top: -1px;
          bottom: -1px;
          width: 4px;
          background: #d97706;
          transform: translateX(-50%);
          z-index: 5;
          pointer-events: auto;
          cursor: pointer;
        }
          pointer-events: auto;
          cursor: default;
        }
        .bar-cp-dot.late { background: #dc2626; }
        .bar-cp-dot.ok { background: #d97706; }

        .ui-tooltip {
          position: fixed;
          z-index: 99999;
          max-width: 260px;
          padding: 6px 10px;
          border-radius: 8px;
          background: rgba(17, 24, 39, 0.96);
          color: #f9fafb;
          font-size: 11.5px;
          font-weight: 500;
          line-height: 1.35;
          box-shadow: 0 8px 20px rgba(0, 0, 0, 0.24), 0 0 0 1px rgba(255, 255, 255, 0.08);
          pointer-events: none;
          opacity: 0;
          transform: translateY(3px);
          transition: opacity 0.12s ease, transform 0.12s ease;
          word-wrap: break-word;
        }
        .ui-tooltip.visible { opacity: 1; transform: translateY(0); }

        .task-row {
          display: flex;
          align-items: center;
          gap: 9px;
          background: #fffdf5;
          border: 1px solid #f3e8c0;
          padding: 7px 10px;
          border-radius: 10px;
          font-size: 12.5px;
          transition: background 0.15s ease, border-color 0.15s ease;
        }
        .task-row:hover { background: #fef9e7; border-color: #eedb96; }
        .task-row input { width: 15px; height: 15px; accent-color: #188038; cursor: pointer; flex-shrink: 0; }
        .next-task-row { font-size: 11px; font-weight: 500; color: #5f6368; padding: 0 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: none; }
        .next-task-row.show { display: block; }
        .next-task-row strong { font-weight: 600; color: #3c4043; }
        .task-title { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 1; color: #202124; font-weight: 600; }

        .top-right-btns { display: inline-flex; align-items: center; gap: 5px; flex-shrink: 0; }
        .pip-task-note-btn {
          flex: 0 0 auto;
          width: 24px;
          height: 24px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          border: none;
          background: transparent;
          color: #7c6830;
          border-radius: 6px;
          cursor: pointer;
          transition: background 0.12s ease, color 0.12s ease;
        }
        .pip-task-note-btn:hover { background: rgba(180, 140, 40, 0.15); color: #202124; }
        .actions { display: flex; gap: 7px; }
        button.act {
          flex: 1;
          height: 34px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          border: 1px solid #e8eaed;
          background: #f8f9fa;
          color: #3c4043;
          border-radius: 10px;
          padding: 0 10px;
          cursor: pointer;
          transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease, transform 0.1s ease;
        }
        button.act:hover { background: #f1f3f4; border-color: #dadce0; color: #202124; }
        button.act:active { transform: scale(0.97); }
        @media (max-height: 215px) {
          body { padding: 8px 10px; gap: 6px; }
          .next-line { display: none; }
          .time { font-size: 22px; }
          button.act { height: 28px; }
        }
        @media (max-width: 280px) {
          body { padding: 8px; }
          .time { font-size: 20px; }
          .task-box { padding: 5px 8px; font-size: 11px; }
        }
        button.act.primary { flex: 1.4; background: #202124; color: #ffffff; border-color: #202124; box-shadow: 0 1px 2px rgba(0,0,0,0.12); }
        button.act.primary:hover { background: #3c4043; border-color: #3c4043; }
        button.act.mic-on { background: #e8f0fe; color: #1967d2; border-color: #aecbfa; }
        button.act.mic-off { background: #f8f9fa; color: #5f6368; border-color: #dadce0; }

        /* Ultra-Compact 1-Line Pill Mode */
        body.compact { padding: 8px 12px; gap: 0; flex-direction: row; align-items: center; }
        body.compact .bar-track,
        body.compact .actions,
        body.compact .pct-pill,
        body.compact .next-task-row,
        body.compact .status-text,
        body.compact .jerry-pill { display: none !important; }
        body.compact .top { flex: 0 0 auto; }
        body.compact .status-row { padding: 4px; background: transparent; }
        body.compact .mid-row { flex: 0 0 auto; }
        body.compact .time { font-size: 20px; }
        body.compact .task-row { flex: 1; min-width: 0; padding: 5px 9px; margin: 0 8px; font-size: 12px; }
      </style>
    `;
    pipWin.document.body.innerHTML = `
      <div class="top">
        <div class="top-left">
          <div class="status-row"><span id="pipDot" class="dot"></span><span id="pipStatus" class="status-text">Running</span></div>
          <span id="pipJerry" class="jerry-pill"></span>
        </div>
        <div class="top-right-btns">
          <button id="pipMainNoteBtn" class="compact-btn" type="button" title="Open Main Note (Thoughts)" aria-label="Open Main Note">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
          </button>
          <button id="pipCompactBtn" class="compact-btn" type="button" title="Toggle compact pill">▴</button>
        </div>
      </div>
      <div class="mid-row">
        <div id="pipTime" class="time">00:00</div>
        <span id="pipPct" class="pct-pill">0%</span>
      </div>
      <div class="bar-track"><div id="pipBar" class="bar-fill"></div><div id="pipCheckpoints" class="bar-checkpoints"></div></div>
      <div id="pipTaskRow" class="task-row">
        <input id="pipTaskCheck" type="checkbox" title="Mark current task done" />
        <span id="pipTaskTitle" class="task-title">No active task</span>
        <button id="pipTaskNoteBtn" class="pip-task-note-btn" type="button" title="View or edit task note" aria-label="Task note">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
        </button>
      </div>
      <div id="pipNextTask" class="next-task-row"></div>
      <div class="actions">
        <button id="pipToggleBtn" class="act primary" type="button" title="Pause timer" aria-label="Pause timer">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>
        </button>
        <button id="pipMicBtn" class="act" type="button" aria-label="Wake Jerry">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/></svg>
        </button>
        <button id="pipQuietBtn" class="act" type="button" title="Quiet mode (announcements only)" aria-label="Quiet mode">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.73 21a2 2 0 0 1-3.46 0"/><path d="M18.63 13A17.89 17.89 0 0 1 18 8"/><path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14"/><path d="M18 8a6 6 0 0 0-9.33-5"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
        </button>
        <button id="pipFocusBtn" class="act" type="button" title="Return to main screen" aria-label="Return to main screen">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
        </button>
      </div>
    `;

    pipWin.document.getElementById('pipCompactBtn').addEventListener('click', () => {
      state.pipCompact = !state.pipCompact;
      pipWin.document.body.classList.toggle('compact', state.pipCompact);
      const cBtn = pipWin.document.getElementById('pipCompactBtn');
      if (cBtn) cBtn.textContent = state.pipCompact ? '▾' : '▴';
      try {
        pipWin.resizeTo(state.pipCompact ? 340 : 340, state.pipCompact ? 74 : 220);
      } catch (_) { }
    });
    const pipMainNoteBtn = pipWin.document.getElementById('pipMainNoteBtn');
    if (pipMainNoteBtn) {
      pipMainNoteBtn.addEventListener('click', () => {
        window.focus();
        openMainNoteModal();
      });
    }
    const pipTaskNoteBtn = pipWin.document.getElementById('pipTaskNoteBtn');
    if (pipTaskNoteBtn) {
      pipTaskNoteBtn.addEventListener('click', () => {
        const active = getCurrentActiveTask();
        if (active) {
          window.focus();
          openTaskNoteModal(active.id);
        }
      });
    }
    const pipTimeEl = pipWin.document.getElementById('pipTime');
    if (pipTimeEl) {
      pipTimeEl.style.cursor = 'pointer';
      pipTimeEl.addEventListener('click', () => {
        state.timerDisplayMode = state.timerDisplayMode === 'checkpoint' ? 'total' : 'checkpoint';
        syncPipMiniTimer();
        updateFocusNumbers(getCurrentElapsedMs());
      });
    }
    const pipToggleBtn = pipWin.document.getElementById('pipToggleBtn');
    pipToggleBtn.addEventListener('click', () => {
      if (state.status === 'running') pauseTimer();
      else if (state.status === 'paused') resumeTimer();
    });
    pipToggleBtn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const doc = pipWin.document;
      const existing = doc.getElementById('pipTimedPauseMenu');
      if (existing) existing.remove();
      const isTimedPaused = state.status === 'paused' && state.timedPauseEndMs > Date.now() + 1000;
      const menu = doc.createElement('div');
      menu.id = 'pipTimedPauseMenu';
      menu.style.cssText = 'position:fixed;bottom:54px;left:12px;z-index:9999;background:#fff;border:1px solid #d0d7de;border-radius:12px;padding:10px;box-shadow:0 8px 24px rgba(0,0,0,0.16);font-family:inherit;min-width:190px;';
      const title = isTimedPaused
        ? `Adjust pause (${formatClock(Math.max(0, state.timedPauseEndMs - Date.now()))} left)`
        : 'Pause for…';
      const inputStyle = 'width:68px;padding:5px 8px;border:1px solid #d0d7de;border-radius:8px;font-size:12px;outline:none;';
      const btnStyle = 'padding:5px 9px;border:none;border-radius:8px;background:#1f2328;color:#fff;cursor:pointer;font-size:12px;font-weight:600;';
      const subBtnStyle = 'padding:5px 9px;border:1px solid #d0d7de;border-radius:8px;background:#f6f8fa;color:#1f2328;cursor:pointer;font-size:12px;font-weight:600;';
      const bodyHtml = isTimedPaused
        ? `<div style="display:flex;gap:5px;align-items:center;"><input id="pipTpInput" type="number" min="1" max="180" placeholder="min" style="${inputStyle}" /><button id="pipTpAdd" type="button" style="${btnStyle}">+ Add</button><button id="pipTpSub" type="button" style="${subBtnStyle}">− Reduce</button></div>`
        : `<div style="display:flex;gap:5px;align-items:center;"><input id="pipTpInput" type="number" min="1" max="180" placeholder="min" style="${inputStyle}" /><button id="pipTpGo" type="button" style="${btnStyle}">Pause</button></div>`;
      menu.innerHTML = isTimedPaused ? bodyHtml : `<div style="font-size:11px;font-weight:700;color:#57606a;margin-bottom:6px;">${title}</div>${bodyHtml}`;
      doc.body.appendChild(menu);
      const pipInput = doc.getElementById('pipTpInput');
      if (pipInput) pipInput.focus();
      const submitPip = (sign) => {
        const m = Math.abs(parseInt((pipInput && pipInput.value) || '0', 10));
        if (m > 0) {
          menu.remove();
          if (isTimedPaused) adjustTimedPause(sign * m * 60);
          else applyTimedPause(m * 60);
        }
      };
      const goBtn = doc.getElementById('pipTpGo');
      const addBtn = doc.getElementById('pipTpAdd');
      const subBtn = doc.getElementById('pipTpSub');
      if (goBtn) goBtn.addEventListener('click', () => submitPip(1));
      if (addBtn) addBtn.addEventListener('click', () => submitPip(1));
      if (subBtn) subBtn.addEventListener('click', () => submitPip(-1));
      if (pipInput) {
        pipInput.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter') {
            ev.preventDefault();
            submitPip(1);
          } else if (ev.key === 'Escape') {
            menu.remove();
          }
        });
      }
      const closePipMenu = (ev) => {
        if (!menu.contains(ev.target)) {
          menu.remove();
          doc.removeEventListener('click', closePipMenu);
        }
      };
      setTimeout(() => doc.addEventListener('click', closePipMenu), 0);
    });
    const pipQuietBtnEl = pipWin.document.getElementById('pipQuietBtn');
    if (pipQuietBtnEl) {
      pipQuietBtnEl.addEventListener('click', () => toggleQuietMode());
    }
    pipWin.document.getElementById('pipMicBtn').addEventListener('click', () => {
      if (state.noelState !== 'idle') {
        resetNoelSession();
      } else {
        if (!state.quietMode && !state.micMode && el.micModeBtn) {
          el.micModeBtn.click();
        }
        enterNoelActiveListening('initial', !state.quietMode);
      }
      if (el.focusTimelineLabels) {
        const nowMsLive = Date.now();
        const nowTimeEl = el.focusTimelineLabels.querySelector('.hcal-now-time');
        if (nowTimeEl) {
          nowTimeEl.textContent = isClockBasedSession()
            ? formatTimeInZone(new Date(nowMsLive), state.timezone, true)
            : formatClock(getCurrentElapsedMs());
        }
        const nextDlPillEl = document.querySelector('.hcal-next-dl-pill[data-due-ms]');
        if (nextDlPillEl) {
          const dueMsLive = Number(nextDlPillEl.getAttribute('data-due-ms') || 0);
          const diffMs = dueMsLive - nowMsLive;
          if (diffMs > 0) {
            const strongEl = nextDlPillEl.querySelector('strong');
            if (strongEl) strongEl.textContent = `in ${formatExactCountdown(diffMs)}`;
            nextDlPillEl.classList.toggle('urgent', diffMs <= 10 * 60000);
          } else {
            // Deadline just passed — force calendar refresh to advance to the next upcoming deadline
            _lastFocusTimelineKey = '';
          }
        }
      }

      syncPipMiniTimer();
    });
    pipWin.document.getElementById('pipFocusBtn').addEventListener('click', () => {
      window.focus();
      closePipMiniTimer();
    });
    pipWin.document.getElementById('pipTaskCheck').addEventListener('change', (e) => {
      if (e.target.checked) {
        const active = state.tasks.find((t) => !t.completed);
        if (active) {
          el.completeCurrentTaskCheckbox.checked = true;
          el.completeCurrentTaskCheckbox.dispatchEvent(new Event('change'));
        }
        e.target.checked = false;
      }
    });

    pipWin.addEventListener('pagehide', () => {
      state.pipWindow = null;
      if (el.pipTimerBtn) el.pipTimerBtn.classList.remove('active');
    });

    installCustomTooltips(pipWin.document);
    if (el.focusTimelineLabels) {
      const nowMsLive = Date.now();
      const nowTimeEl = el.focusTimelineLabels.querySelector('.hcal-now-time');
      if (nowTimeEl) {
        nowTimeEl.textContent = isClockBasedSession()
          ? formatTimeInZone(new Date(nowMsLive), state.timezone, true)
          : formatClock(getCurrentElapsedMs());
      }
      const nextDlPillEl = document.querySelector('.hcal-next-dl-pill[data-due-ms]');
      if (nextDlPillEl) {
        const dueMsLive = Number(nextDlPillEl.getAttribute('data-due-ms') || 0);
        const diffMs = dueMsLive - nowMsLive;
        if (diffMs > 0) {
          const strongEl = nextDlPillEl.querySelector('strong');
          if (strongEl) strongEl.textContent = `in ${formatExactCountdown(diffMs)}`;
          nextDlPillEl.classList.toggle('urgent', diffMs <= 10 * 60000);
        } else {
          // Deadline just passed — force calendar refresh to advance to the next upcoming deadline
          _lastFocusTimelineKey = '';
        }
      }
    }

    syncPipMiniTimer();
  }

  function installCustomTooltips(targetDoc) {
    if (!targetDoc || targetDoc._uiTooltipInstalled) return;
    targetDoc._uiTooltipInstalled = true;
    const tipEl = targetDoc.createElement('div');
    tipEl.className = 'ui-tooltip';
    tipEl.setAttribute('role', 'tooltip');
    targetDoc.body.appendChild(tipEl);

    let activeTarget = null;
    let tipLiveTimer = null;

    const hideTip = () => {
      activeTarget = null;
      if (tipLiveTimer) {
        clearInterval(tipLiveTimer);
        tipLiveTimer = null;
      }
      tipEl.classList.remove('visible');
    };

    const computeTipText = (elNode) => {
      let text = (elNode.getAttribute('data-ui-tip') || '').trim();
      const dueMsAttr = Number(elNode.getAttribute('data-due-ms') || 0);
      const dueBase = elNode.getAttribute('data-due-base');
      if (dueMsAttr > 0 && dueBase) {
        const diffMs = dueMsAttr - Date.now();
        text = diffMs > 0 ? `${dueBase} (in ${formatExactCountdown(diffMs)})` : `${dueBase} (passed)`;
      }
      return text;
    };

    const showTipFor = (elNode) => {
      if (!elNode) return;
      const rawTitle = elNode.getAttribute('title');
      if (rawTitle) {
        elNode.setAttribute('data-ui-tip', rawTitle);
        elNode.removeAttribute('title');
      }
      const text = computeTipText(elNode);
      if (!text) {
        hideTip();
        return;
      }
      activeTarget = elNode;
      tipEl.textContent = text;
      tipEl.style.left = '-9999px';
      tipEl.style.top = '-9999px';
      tipEl.classList.add('visible');

      if (tipLiveTimer) {
        clearInterval(tipLiveTimer);
        tipLiveTimer = null;
      }
      if (elNode.hasAttribute('data-due-ms')) {
        tipLiveTimer = setInterval(() => {
          if (!activeTarget || !targetDoc.contains(activeTarget)) {
            hideTip();
            return;
          }
          tipEl.textContent = computeTipText(activeTarget);
        }, 1000);
      }

      const win = targetDoc.defaultView || window;
      const vw = win.innerWidth || 340;
      const vh = win.innerHeight || 220;
      const r = elNode.getBoundingClientRect();
      const tr = tipEl.getBoundingClientRect();
      const gap = 7;

      let left = r.left + r.width / 2 - tr.width / 2;
      left = Math.max(6, Math.min(vw - tr.width - 6, left));

      let top = r.top - tr.height - gap;
      if (top < 6) {
        top = Math.min(vh - tr.height - 6, r.bottom + gap);
      }
      tipEl.style.left = `${Math.round(left)}px`;
      tipEl.style.top = `${Math.round(top)}px`;
    };

    targetDoc.addEventListener('mouseover', (e) => {
      const node = e.target && e.target.closest ? e.target.closest('[title], [data-ui-tip]') : null;
      if (!node) {
        if (activeTarget) hideTip();
        return;
      }
      if (node !== activeTarget) {
        showTipFor(node);
      }
    });

    targetDoc.addEventListener('mouseout', (e) => {
      if (!activeTarget) return;
      const related = e.relatedTarget;
      if (!related || !activeTarget.contains(related)) {
        hideTip();
      }
    });

    targetDoc.addEventListener('pointerdown', hideTip);
    targetDoc.addEventListener('scroll', hideTip, true);
  }

  function closePipMiniTimer() {
    if (state.pipWindow && !state.pipWindow.closed) {
      try {
        state.pipWindow.close();
      } catch (_err) { }
    }
    state.pipWindow = null;
    if (el.pipTimerBtn) el.pipTimerBtn.classList.remove('active');
  }

  function syncPipMiniTimer() {
    const pipWin = state.pipWindow;
    if (!pipWin || pipWin.closed) return;
    const doc = pipWin.document;
    const timeEl = doc.getElementById('pipTime');
    if (!timeEl) return;

    const elapsedMs = getCurrentElapsedMs();
    const remainingMs = Math.max(0, state.totalMs - elapsedMs);
    let pct = state.totalMs > 0 ? Math.min(100, Math.round((elapsedMs / state.totalMs) * 100)) : 0;

    const nowMsForPip = Date.now();
    const pipSched = computeTaskSchedule();
    const nextPipGate = (pipSched.gates || [])
      .filter((g) => g && g.dueMs && g.dueMs > nowMsForPip)
      .sort((a, b) => a.dueMs - b.dueMs)[0];
    if (state.timerDisplayMode === 'checkpoint' && nextPipGate) {
      timeEl.textContent = formatClock(nextPipGate.dueMs - nowMsForPip);
      const cpTotalMs = Math.max(1, nextPipGate.dueMs - (nowMsForPip - elapsedMs));
      pct = Math.min(100, Math.max(0, Math.round((elapsedMs / cpTotalMs) * 100)));
    } else {
      timeEl.textContent = formatClock(remainingMs);
    }
    timeEl.removeAttribute('title');
    const pctEl = doc.getElementById('pipPct');
    if (pctEl) pctEl.textContent = `${pct}%`;
    const barEl = doc.getElementById('pipBar');
    barEl.style.width = `${pct}%`;
    const curActiveForBar = getCurrentActiveTask();
    const spentMin = curActiveForBar ? Math.floor((curActiveForBar.spentMs || 0) / 60000) : 0;
    const spentStr = curActiveForBar ? (spentMin > 0 ? `${formatEstMinutes(spentMin)} spent` : '<1m spent') : '';
    const barTip = curActiveForBar ? `${curActiveForBar.title} · ${spentStr}` : 'Focus Timer';
    barEl.title = barTip;
    barEl.setAttribute('data-ui-tip', barTip);

    const sched = computeTaskSchedule();
    // Render only upcoming (future) checkpoint dots along the PiP progress bar with live countdown
    const cpEl = doc.getElementById('pipCheckpoints');
    if (cpEl && state.totalMs > 0) {
      const nowMs = Date.now();
      const sessionStartMs = nowMs - elapsedMs;
      const inCpMode = state.timerDisplayMode === 'checkpoint' && Boolean(nextPipGate);
      const barSpanMs = inCpMode ? Math.max(1, nextPipGate.dueMs - sessionStartMs) : state.totalMs;
      const gates = (sched.gates || [])
        .filter((g) => g && g.dueMs && g.dueMs > nowMs && (!inCpMode || g.dueMs <= nextPipGate.dueMs))
        .sort((a, b) => a.dueMs - b.dueMs);
      const dots = gates
        .map((g) => {
          const rawPct = ((g.dueMs - sessionStartMs) / barSpanMs) * 100;
          const posPct = inCpMode ? 100 : Math.max(2, Math.min(98, rawPct));
          const posStyle = inCpMode ? 'left:100%;transform:translateX(-100%);' : `left:${posPct.toFixed(1)}%;`;
          const dueStr = formatDueByDisplay(g.dueBy);
          const minsLeft = Math.max(1, Math.ceil((g.dueMs - nowMs) / 60000));
          const dueBase = `${dueStr} · ${g.taskTitle}`;
          const tip = `${dueBase} (in ${formatEstMinutes(minsLeft)})`;
          return `<span class="bar-cp-dot ${g.isLate ? 'late' : 'ok'}" style="${posStyle}" title="${escapeHtml(tip)}" data-ui-tip="${escapeHtml(tip)}" data-due-ms="${g.dueMs}" data-due-base="${escapeHtml(dueBase)}"></span>`;
        })
        .join('');
      let segCursor = elapsedMs;
      const seqItems = (sched.items || []).filter((it) => !it.isParallel && it.allocatedMs > 0);
      let visibleItems = seqItems;
      if (inCpMode && nextPipGate) {
        const gatePos = seqItems.findIndex((it) => it.task && it.task.id === nextPipGate.taskId);
        if (gatePos !== -1) {
          visibleItems = seqItems.slice(0, gatePos + 1);
        }
      }
      const taskSegs = visibleItems
        .map((it) => {
          const leftPct = Math.max(0, Math.min(100, (segCursor / barSpanMs) * 100));
          segCursor += it.allocatedMs;
          if (leftPct >= 100) return '';
          const rightPct = Math.max(leftPct, Math.min(100, (segCursor / barSpanMs) * 100));
          const wPct = rightPct - leftPct;
          const mins = Math.max(1, Math.round(it.allocatedMs / 60000));
          const kind = it.dueBy ? `Deadline ${formatDueByDisplay(it.dueBy)}` : (it.isFlexible ? 'Flexible' : 'Fixed');
          const tip = `${it.task.title} · ${formatEstMinutes(mins)} (${kind})`;
          return `<span class="pip-task-seg" style="position:absolute;top:0;bottom:0;left:${leftPct.toFixed(2)}%;width:${wPct.toFixed(2)}%;border-right:1px solid #ffffff;background:rgba(0,0,0,0.06);box-sizing:border-box;pointer-events:auto;" title="${escapeHtml(tip)}" data-ui-tip="${escapeHtml(tip)}"></span>`;
        })
        .join('');
      const combined = taskSegs + dots;
      if (cpEl.dataset.cpKey !== combined) {
        cpEl.dataset.cpKey = combined;
        cpEl.innerHTML = combined;
      }
    }

    const isListening = state.noelState !== 'idle';
    const dot = doc.getElementById('pipDot');
    dot.className = `dot ${isListening ? 'listening' : state.status === 'paused' ? 'paused' : ''}`;
    dot.style.display = state.status === 'paused' ? 'none' : '';
    const pipStatusEl = doc.getElementById('pipStatus');
    if (state.status === 'paused') {
      pipStatusEl.textContent = state.timedPauseEndMs > Date.now() + 500
        ? `⏸ ${formatClock(state.timedPauseEndMs - Date.now())}`
        : '⏸';
    } else {
      pipStatusEl.textContent = 'Running';
    }

    // #4: Live "Hey Jerry" visual confirmation inside PiP
    const jerryEl = doc.getElementById('pipJerry');
    const liveBoxTxt = (el.noelBoxText && el.noelBoxText.textContent) || '';
    if (isListening) {
      jerryEl.textContent = liveBoxTxt.startsWith('Listening:') ? `🎙️ ${liveBoxTxt.replace('Listening:', '').trim()}` : '🎙️ Listening...';
    } else if (state.isSpeaking) {
      jerryEl.textContent = '🔊 Jerry';
    } else if (liveBoxTxt.startsWith('Heard:')) {
      jerryEl.textContent = liveBoxTxt;
    } else {
      jerryEl.textContent = '';
    }

    // #2 & #6: Smart minimal deadline/pace pill + color-reactive progress bar & urgency border
    const nextGate = (sched.gates || [])[0] || null;
    const paceChip = doc.getElementById('pipPaceChip');
    let urgency = 'ok';
    if (sched.dominoRisk || (nextGate && nextGate.isLate)) {
      urgency = 'danger';
    } else if (remainingMs > 0 && remainingMs <= 60000) {
      urgency = 'warn';
    } else if (nextGate && nextGate.openCount === 0 && nextGate.fixedMs > 0 && nextGate.bufferMs <= 4 * 60000) {
      urgency = 'warn';
    }

    barEl.className = `bar-fill ${urgency !== 'ok' ? urgency : ''}`;
    doc.body.classList.toggle('state-listening', isListening);
    doc.body.classList.toggle('state-warn', !isListening && urgency === 'warn');
    doc.body.classList.toggle('state-danger', !isListening && urgency === 'danger');

    const remainingTasks = state.tasks.filter((t) => !t.completed);
    const activeTask = remainingTasks[0] || null;
    const nextTask = remainingTasks[1] || null;

    const nextTaskEl = doc.getElementById('pipNextTask');
    if (nextTaskEl) {
      if (nextTask) {
        nextTaskEl.innerHTML = `<strong>Up next:</strong> ${escapeHtml(nextTask.title)}`;
        nextTaskEl.title = `Up next: ${nextTask.title}`;
        nextTaskEl.className = 'next-task-row show';
      } else {
        nextTaskEl.textContent = '';
        nextTaskEl.title = '';
        nextTaskEl.className = 'next-task-row';
      }
    }

    const taskCheck = doc.getElementById('pipTaskCheck');
    const taskTitle = doc.getElementById('pipTaskTitle');
    if (activeTask) {
      taskCheck.style.display = '';
      taskTitle.textContent = activeTask.title;
    } else {
      taskCheck.style.display = 'none';
      taskTitle.textContent = 'All tasks done';
    }

    const toggleBtn = doc.getElementById('pipToggleBtn');
    const isPaused = state.status === 'paused';
    const nextToggleState = isPaused ? 'paused' : 'running';
    if (toggleBtn && toggleBtn.dataset.iconState !== nextToggleState) {
      toggleBtn.dataset.iconState = nextToggleState;
      toggleBtn.title = isPaused ? 'Resume timer' : 'Pause timer';
      toggleBtn.setAttribute('aria-label', toggleBtn.title);
      toggleBtn.innerHTML = isPaused
        ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>'
        : '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>';
    }

    const micBtn = doc.getElementById('pipMicBtn');
    if (micBtn) {
      micBtn.removeAttribute('title');
      micBtn.setAttribute('aria-label', isListening ? 'Listening' : 'Wake Jerry');
      micBtn.className = `act ${isListening ? 'mic-on' : ''}`;
    }
    const quietBtn = doc.getElementById('pipQuietBtn');
    if (quietBtn) {
      const qOn = Boolean(state.quietMode);
      quietBtn.title = qOn ? 'Quiet mode ON (announcements only)' : 'Quiet mode OFF (click to silence all except announcements)';
      quietBtn.setAttribute('aria-label', quietBtn.title);
      quietBtn.setAttribute('aria-pressed', String(qOn));
      quietBtn.className = `act ${qOn ? 'mic-on' : ''}`;
      quietBtn.style.borderColor = qOn ? '#d97706' : '';
      quietBtn.style.color = qOn ? '#d97706' : '';
      quietBtn.style.background = qOn ? '#fffbeb' : '';
    }
  }

  // =========================================================================
  // Melodic Focus Music Engine (Generative Ambient Music + Embedded Hz)
  // =========================================================================
  // Warm 432 Hz concert pitch conversion (MIDI note -> Hz)
  function midiToWarmHz(midi) {
    return 432 * Math.pow(2, (midi - 69) / 12);
  }

  // Keep harmonic binaural carrier in a warm, gentle mid-low octave (~145-230 Hz)
  function chordRootToCarrierHz(midi) {
    let hz = midiToWarmHz(midi);
    while (hz < 145) hz *= 2;
    while (hz > 235) hz /= 2;
    return hz;
  }

  const FOCUS_MUSIC_PRESETS = {
    calm_flow: {
      id: 'calm_flow',
      name: 'Calm Flow',
      hz: 10,
      shortLabel: '10 Hz',
      bpm: 66,
      brightness: 1650,
      pluckBrightness: 2100,
      reverbMix: 0.44,
      delayMix: 0.22,
      binauralMix: 0.045, // Whisper-soft harmonic stereo Hz undercurrent (zero audible buzz)
      shimmerModDepth: 0.035,
      arpDensity: 0.42,
      melodyDensity: 0.32,
      // Dreamy F Major / D Minor ambient progression (8 bars)
      chords: [
        { root: 41, notes: [53, 57, 60, 64, 67] }, // Fmaj9
        { root: 48, notes: [55, 60, 64, 67, 74] }, // Cmaj9
        { root: 38, notes: [50, 57, 60, 64, 69] }, // Dm9
        { root: 45, notes: [52, 57, 60, 64, 67] }, // Am7
        { root: 46, notes: [53, 58, 62, 65, 69] }, // Bbmaj7
        { root: 41, notes: [53, 57, 60, 64, 69] }, // Fmaj7
        { root: 43, notes: [50, 55, 58, 62, 65] }, // Gm7
        { root: 48, notes: [55, 58, 62, 65, 67] }, // C9sus4
      ],
      melodyScale: [65, 67, 69, 72, 74, 76, 77, 79, 81],
    },
    deep_focus: {
      id: 'deep_focus',
      name: 'Deep Focus',
      hz: 14,
      shortLabel: '14 Hz',
      bpm: 84,
      brightness: 2150,
      pluckBrightness: 2700,
      reverbMix: 0.36,
      delayMix: 0.24,
      binauralMix: 0.048,
      shimmerModDepth: 0.04,
      arpDensity: 0.68,
      melodyDensity: 0.36,
      // Warm, flowing D Major / B Minor Rhodes + arpeggio progression (8 bars)
      chords: [
        { root: 38, notes: [50, 57, 61, 64, 66] }, // Dmaj9
        { root: 45, notes: [52, 57, 61, 64, 69] }, // Aadd9
        { root: 47, notes: [54, 59, 62, 66, 69] }, // Bm7
        { root: 43, notes: [50, 55, 59, 62, 66] }, // Gmaj7
        { root: 38, notes: [50, 57, 62, 64, 66] }, // Dadd9
        { root: 42, notes: [54, 57, 61, 64, 69] }, // F#m7
        { root: 43, notes: [50, 55, 59, 64, 66] }, // Gmaj9
        { root: 45, notes: [52, 57, 62, 64, 69] }, // Asus4
      ],
      melodyScale: [64, 66, 69, 71, 73, 76, 78, 81],
    },
    peak_gamma: {
      id: 'peak_gamma',
      name: 'Peak Gamma',
      hz: 40,
      shortLabel: '40 Hz',
      bpm: 96,
      brightness: 2800,
      pluckBrightness: 3400,
      reverbMix: 0.30,
      delayMix: 0.25,
      binauralMix: 0.045,
      shimmerModDepth: 0.045,
      arpDensity: 0.78,
      melodyDensity: 0.42,
      chords: [
        { root: 40, notes: [52, 59, 62, 66, 67] }, // Em9
        { root: 48, notes: [55, 60, 64, 67, 71] }, // Cmaj7
        { root: 43, notes: [50, 55, 59, 62, 66] }, // Gmaj7
        { root: 38, notes: [50, 57, 62, 66, 69] }, // D
        { root: 40, notes: [52, 55, 59, 62, 66] }, // Em9
        { root: 48, notes: [55, 60, 64, 67, 74] }, // Cmaj9
        { root: 45, notes: [52, 57, 60, 64, 67] }, // Am7
        { root: 47, notes: [54, 59, 64, 66, 71] }, // Bsus4
      ],
      melodyScale: [64, 66, 67, 71, 72, 74, 76, 78, 79],
    },
  };

  const focusMusic = {
    ctx: null,
    masterGain: null,
    duckGain: null,
    pauseGain: null,
    musicBus: null,
    toneFilter: null,
    reverbGain: null,
    delayGain: null,
    binauralGain: null,
    leftOsc: null,
    rightOsc: null,
    shimmerOsc: null,
    shimmerLfo: null,
    shimmerLfoGain: null,
    shimmerGain: null,
    schedulerId: null,
    nextStepTime: 0,
    stepIndex: 0, // 8th-note steps (8 steps per 4/4 bar)
    chordIndex: 0,
    lastMelodyIdx: 3,
    isPlaying: false,
    isDucked: false,
    isPausedForTimer: false,
    isListeningBoxActive: false,
    unduckTimer: null,
    stopTimer: null,
  };

  function getActiveFocusPreset() {
    return FOCUS_MUSIC_PRESETS[state.musicPreset] || FOCUS_MUSIC_PRESETS.deep_focus;
  }

  function musicVolumeToGain(volPercent) {
    const norm = Math.max(0.05, Math.min(1, (volPercent || 35) / 100));
    return Math.pow(norm, 1.35) * 0.68;
  }

  // Generate a warm stereo algorithmic reverb impulse response (no external files)
  function createWarmReverbBuffer(ctx) {
    const sampleRate = ctx.sampleRate || 44100;
    const durationSec = 2.6;
    const length = Math.floor(sampleRate * durationSec);
    const buffer = ctx.createBuffer(2, length, sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const env = Math.pow(1 - t, 2.8);
        const white = Math.random() * 2 - 1;
        // Soft low-pass smoothing inside the IR for silky ambient tail
        lp = lp * 0.72 + white * 0.28;
        data[i] = lp * env * 0.65;
      }
    }
    return buffer;
  }

  function connectWithOptionalPan(ctx, node, dest, panValue, time) {
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(Math.max(-0.85, Math.min(0.85, panValue)), time);
      node.connect(panner);
      panner.connect(dest);
    } else {
      node.connect(dest);
    }
  }

  // Warm Felt Piano / Rhodes voice (smooth natural attack, harmonic decay)
  function playFeltPianoNote(ctx, dest, freq, time, duration, velocity, pan, cutoff) {
    const noteGain = ctx.createGain();
    noteGain.gain.setValueAtTime(0.0001, time);
    noteGain.gain.linearRampToValueAtTime(velocity, time + 0.032);
    noteGain.gain.exponentialRampToValueAtTime(Math.max(0.0001, velocity * 0.42), time + duration * 0.45);
    noteGain.gain.exponentialRampToValueAtTime(0.0001, time + duration);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(4800, cutoff * 1.45), time);
    filter.frequency.exponentialRampToValueAtTime(Math.max(360, cutoff * 0.45), time + duration * 0.85);
    filter.Q.setValueAtTime(0.6, time);

    const osc1 = ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(freq, time);

    const osc2 = ctx.createOscillator();
    const osc2Gain = ctx.createGain();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(freq * 2, time);
    osc2Gain.gain.setValueAtTime(0.18, time);
    osc2Gain.gain.exponentialRampToValueAtTime(0.001, time + Math.min(duration, 1.1));

    const osc3 = ctx.createOscillator();
    const osc3Gain = ctx.createGain();
    osc3.type = 'sine';
    osc3.frequency.setValueAtTime(freq * 3, time);
    osc3Gain.gain.setValueAtTime(0.045, time);
    osc3Gain.gain.exponentialRampToValueAtTime(0.0005, time + Math.min(duration * 0.5, 0.45));

    osc1.connect(filter);
    osc2.connect(osc2Gain);
    osc2Gain.connect(filter);
    osc3.connect(osc3Gain);
    osc3Gain.connect(filter);

    filter.connect(noteGain);
    connectWithOptionalPan(ctx, noteGain, dest, pan, time);

    osc1.start(time);
    osc2.start(time);
    osc3.start(time);
    const stopAt = time + duration + 0.06;
    osc1.stop(stopAt);
    osc2.stop(stopAt);
    osc3.stop(stopAt);
  }

  // Soft Plucked Harp / Kalimba arpeggio voice
  function playPluckNote(ctx, dest, freq, time, duration, velocity, pan, cutoff) {
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(velocity, time + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, time + duration);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff, time);
    filter.frequency.exponentialRampToValueAtTime(Math.max(420, cutoff * 0.3), time + duration);
    filter.Q.setValueAtTime(0.8, time);

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, time);

    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(freq, time);
    subGain.gain.setValueAtTime(0.55, time);

    osc.connect(filter);
    sub.connect(subGain);
    subGain.connect(filter);
    filter.connect(env);
    connectWithOptionalPan(ctx, env, dest, pan, time);

    osc.start(time);
    sub.start(time);
    const stopAt = time + duration + 0.05;
    osc.stop(stopAt);
    sub.stop(stopAt);
  }

  // Deep Warm Sub-Bass voice
  function playWarmBassNote(ctx, dest, freq, time, duration, velocity) {
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(velocity, time + 0.05);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0001, velocity * 0.55), time + duration * 0.6);
    env.gain.exponentialRampToValueAtTime(0.0001, time + duration);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(240, time);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, time);

    const warm2 = ctx.createOscillator();
    const warm2Gain = ctx.createGain();
    warm2.type = 'sine';
    warm2.frequency.setValueAtTime(freq * 2, time);
    warm2Gain.gain.setValueAtTime(0.14, time);

    osc.connect(filter);
    warm2.connect(warm2Gain);
    warm2Gain.connect(filter);
    filter.connect(env);
    env.connect(dest);

    osc.start(time);
    warm2.start(time);
    const stopAt = time + duration + 0.06;
    osc.stop(stopAt);
    warm2.stop(stopAt);
  }

  function scheduleMusicStep(stepTime) {
    if (!focusMusic.isPlaying || !focusMusic.ctx || !focusMusic.musicBus) return;
    const ctx = focusMusic.ctx;
    const preset = getActiveFocusPreset();
    const chords = preset.chords;
    const stepInBar = focusMusic.stepIndex % 8; // 8 eighth-notes per 4/4 bar
    const barIndex = Math.floor(focusMusic.stepIndex / 8) % chords.length;
    const chord = chords[barIndex];
    const stepDur = 60 / preset.bpm / 2; // duration of 1 eighth note
    const barDur = stepDur * 8;

    // Bar downbeat: play warm rolled piano chord + bass + glide embedded Hz carrier to chord root
    if (stepInBar === 0) {
      focusMusic.chordIndex = barIndex;
      const carrierHz = chordRootToCarrierHz(chord.root);
      try {
        if (focusMusic.leftOsc) focusMusic.leftOsc.frequency.setTargetAtTime(carrierHz, stepTime, 0.35);
        if (focusMusic.rightOsc) focusMusic.rightOsc.frequency.setTargetAtTime(carrierHz + preset.hz, stepTime, 0.35);
        if (focusMusic.shimmerOsc) focusMusic.shimmerOsc.frequency.setTargetAtTime(carrierHz * 2, stepTime, 0.45);
      } catch (_) { }

      // Soft warm bass root
      playWarmBassNote(ctx, focusMusic.musicBus, midiToWarmHz(chord.root), stepTime, barDur * 0.95, 0.28);

      // Gently rolled warm felt-piano chord (sounds human & musical)
      chord.notes.forEach((midi, idx) => {
        const strumOffset = idx * 0.028 + Math.random() * 0.008;
        const vel = (idx === 0 ? 0.13 : 0.105) * (0.9 + Math.random() * 0.18);
        const pan = -0.35 + (idx / Math.max(1, chord.notes.length - 1)) * 0.7;
        playFeltPianoNote(
          ctx,
          focusMusic.musicBus,
          midiToWarmHz(midi),
          stepTime + strumOffset,
          barDur * 0.92,
          vel,
          pan,
          preset.brightness
        );
      });
    }

    // Gentle mid-bar bass pulse for Deep Focus & Peak Gamma
    if (stepInBar === 4 && preset.id !== 'calm_flow') {
      playWarmBassNote(ctx, focusMusic.musicBus, midiToWarmHz(chord.root + 7), stepTime, barDur * 0.45, 0.14);
    }

    // Soft rhythmic chord re-touch on beat 3.5 occasionally
    if (stepInBar === 5 && Math.random() < 0.45) {
      const upperNote = chord.notes[chord.notes.length - 1];
      playFeltPianoNote(
        ctx,
        focusMusic.musicBus,
        midiToWarmHz(upperNote),
        stepTime,
        stepDur * 3.2,
        0.07,
        0.25,
        preset.brightness * 0.9
      );
    }

    // Flowing musical arpeggio pluck pattern
    const arpPattern = [0, 2, 1, 3, 2, 4, 3, 1];
    if (stepInBar > 0 && Math.random() < preset.arpDensity) {
      const noteIdx = arpPattern[stepInBar % arpPattern.length] % chord.notes.length;
      const octaveLift = stepInBar % 4 === 3 && Math.random() < 0.45 ? 12 : 0;
      const freq = midiToWarmHz(chord.notes[noteIdx] + octaveLift);
      const vel = (stepInBar % 2 === 0 ? 0.11 : 0.078) * (0.85 + Math.random() * 0.25);
      const pan = Math.sin(focusMusic.stepIndex * 0.7) * 0.45;
      playPluckNote(
        ctx,
        focusMusic.musicBus,
        freq,
        stepTime + Math.random() * 0.008,
        stepDur * (preset.id === 'calm_flow' ? 3.4 : 2.3),
        vel,
        pan,
        preset.pluckBrightness
      );
    }

    // Lyrical top melody motif (stepwise natural motion)
    if ((stepInBar === 2 || stepInBar === 6) && Math.random() < preset.melodyDensity) {
      const scale = preset.melodyScale;
      const delta = Math.random() < 0.5 ? -1 : 1;
      const jump = Math.random() < 0.25 ? delta * 2 : delta;
      focusMusic.lastMelodyIdx = Math.max(0, Math.min(scale.length - 1, focusMusic.lastMelodyIdx + jump));
      const melMidi = scale[focusMusic.lastMelodyIdx];
      const vel = 0.088 * (0.85 + Math.random() * 0.25);
      playFeltPianoNote(
        ctx,
        focusMusic.musicBus,
        midiToWarmHz(melMidi),
        stepTime + 0.01,
        stepDur * 4.5,
        vel,
        (Math.random() - 0.5) * 0.5,
        preset.brightness * 1.15
      );
    }

    focusMusic.stepIndex += 1;
  }

  function runFocusMusicScheduler() {
    if (!focusMusic.isPlaying || !focusMusic.ctx) return;
    if (focusMusic.isPausedForTimer || focusMusic.ctx.state === 'suspended') {
      focusMusic.nextStepTime = focusMusic.ctx.currentTime + 0.08;
      return;
    }
    const preset = getActiveFocusPreset();
    const stepDur = 60 / preset.bpm / 2;
    // 1.5s lookahead survives background-tab setInterval throttling (1000ms) with zero dropouts
    const lookaheadSec = 1.5;
    const now = focusMusic.ctx.currentTime;
    if (focusMusic.nextStepTime < now - 0.5) {
      focusMusic.nextStepTime = now + 0.08;
    }
    while (focusMusic.nextStepTime < now + lookaheadSec) {
      scheduleMusicStep(focusMusic.nextStepTime);
      focusMusic.nextStepTime += stepDur;
    }
  }

  function startFocusMusic() {
    if (focusMusic.stopTimer) {
      clearTimeout(focusMusic.stopTimer);
      focusMusic.stopTimer = null;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      showToast('Your browser does not support Web Audio focus music.', '⚠️');
      state.musicEnabled = false;
      updateFocusMusicUI();
      return;
    }

    const preset = getActiveFocusPreset();

    if (focusMusic.isPlaying && focusMusic.ctx) {
      if (focusMusic.ctx.state === 'suspended') {
        focusMusic.ctx.resume().catch(() => { });
      }
      applyFocusMusicPreset(preset);
      const now = focusMusic.ctx.currentTime;
      focusMusic.masterGain.gain.setTargetAtTime(musicVolumeToGain(state.musicVolume), now, 0.25);
      return;
    }

    try {
      // Use 'playback' latencyHint for a larger, glitch-free audio buffer (prevents crackling/dropouts under CPU load or in background tabs)
      let ctx;
      try {
        ctx = new AudioCtx({ latencyHint: 'playback' });
      } catch (_) {
        ctx = new AudioCtx();
      }
      const now = ctx.currentTime;

      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(0.0001, now);

      const duckGain = ctx.createGain();
      const startDucked = isJerryBusySpeakingOrListening() || focusMusic.isDucked;
      duckGain.gain.setValueAtTime(startDucked ? FOCUS_MUSIC_DUCK_GAIN : 1.0, now);

      const pauseGain = ctx.createGain();
      const startPaused = state.status === 'paused';
      focusMusic.isPausedForTimer = startPaused;
      pauseGain.gain.setValueAtTime(startPaused ? 0.0001 : 1.0, now);

      // Gentle soft limiter prevents digital clipping/scratching when chords + reverb overlap
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.setValueAtTime(-6, now);


      masterGain.connect(duckGain);
      duckGain.connect(pauseGain);
      pauseGain.connect(limiter);
      limiter.connect(ctx.destination);

      const musicBus = ctx.createGain();
      const toneFilter = ctx.createBiquadFilter();
      toneFilter.type = 'lowpass';
      toneFilter.frequency.setValueAtTime(preset.brightness * 1.6, now);
      musicBus.connect(toneFilter);
      toneFilter.connect(masterGain);

      const convolver = ctx.createConvolver();
      const irLen = Math.floor(ctx.sampleRate * 2.2);
      const irBuf = ctx.createBuffer(2, irLen, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const data = irBuf.getChannelData(ch);
        for (let i = 0; i < irLen; i++) {
          data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / irLen, 2.4);
        }
      }
      convolver.buffer = irBuf;

      const reverbGain = ctx.createGain();
      reverbGain.gain.setValueAtTime(preset.reverbMix * 0.78, now);
      toneFilter.connect(convolver);
      convolver.connect(reverbGain);
      reverbGain.connect(masterGain);

      // Subliminal Chord-Locked Stereo Binaural Carrier (tucked smoothly under the music, zero harsh vibration)
      const firstChord = preset.chords[0];
      const initialCarrier = chordRootToCarrierHz(firstChord.root);

      const binauralGain = ctx.createGain();
      binauralGain.gain.setValueAtTime(preset.binauralMix, now);
      binauralGain.connect(masterGain);

      const leftOsc = ctx.createOscillator();
      const rightOsc = ctx.createOscillator();
      leftOsc.type = 'sine';
      rightOsc.type = 'sine';
      leftOsc.frequency.setValueAtTime(initialCarrier, now);
      rightOsc.frequency.setValueAtTime(initialCarrier + preset.hz, now);

      if (typeof ctx.createStereoPanner === 'function') {
        const leftPan = ctx.createStereoPanner();
        const rightPan = ctx.createStereoPanner();
        leftPan.pan.setValueAtTime(-1, now);
        rightPan.pan.setValueAtTime(1, now);
        leftOsc.connect(leftPan);
        rightOsc.connect(rightPan);
        leftPan.connect(binauralGain);
        rightPan.connect(binauralGain);
      } else {
        leftOsc.connect(binauralGain);
        rightOsc.connect(binauralGain);
      }
      leftOsc.start(now);
      rightOsc.start(now);

      // Silky harmonic air shimmer with ultra-gentle phase-locking at target Hz
      const shimmerOsc = ctx.createOscillator();
      shimmerOsc.type = 'sine';
      shimmerOsc.frequency.setValueAtTime(initialCarrier * 2, now);

      const shimmerGain = ctx.createGain();
      shimmerGain.gain.setValueAtTime(0.032, now);

      const shimmerLfo = ctx.createOscillator();
      const shimmerLfoGain = ctx.createGain();
      shimmerLfo.type = 'sine';
      shimmerLfo.frequency.setValueAtTime(preset.hz, now);
      shimmerLfoGain.gain.setValueAtTime(preset.shimmerModDepth * 0.25, now);
      shimmerLfo.connect(shimmerLfoGain);
      shimmerLfoGain.connect(shimmerGain.gain);

      shimmerOsc.connect(shimmerGain);
      shimmerGain.connect(convolver);
      shimmerOsc.start(now);
      shimmerLfo.start(now);

      // Gentle fade-in
      masterGain.gain.setTargetAtTime(musicVolumeToGain(state.musicVolume), now + 0.03, 0.35);

      focusMusic.ctx = ctx;
      focusMusic.masterGain = masterGain;
      focusMusic.duckGain = duckGain;
      focusMusic.pauseGain = pauseGain;
      focusMusic.musicBus = musicBus;
      focusMusic.toneFilter = toneFilter;
      focusMusic.reverbGain = reverbGain;
      focusMusic.delayGain = null;
      focusMusic.binauralGain = binauralGain;
      focusMusic.leftOsc = leftOsc;
      focusMusic.rightOsc = rightOsc;
      focusMusic.shimmerOsc = shimmerOsc;
      focusMusic.shimmerLfo = shimmerLfo;
      focusMusic.shimmerLfoGain = shimmerLfoGain;
      focusMusic.shimmerGain = shimmerGain;
      focusMusic.stepIndex = 0;
      focusMusic.chordIndex = 0;
      focusMusic.lastMelodyIdx = 3;
      focusMusic.nextStepTime = now + 0.06;
      focusMusic.isPlaying = true;

      // Kick off first bar immediately and start lookahead musical scheduler
      runFocusMusicScheduler();
      focusMusic.schedulerId = setInterval(runFocusMusicScheduler, 200);
    } catch (_) {
      state.musicEnabled = false;
      updateFocusMusicUI();
    }
  }

  function applyFocusMusicPreset(presetOrKey) {
    const preset = typeof presetOrKey === 'string'
      ? (FOCUS_MUSIC_PRESETS[presetOrKey] || getActiveFocusPreset())
      : (presetOrKey || getActiveFocusPreset());
    if (!preset) return;
    state.musicPreset = preset.id;
    saveSettings();
    updateFocusMusicUI();
    if (!focusMusic.isPlaying || !focusMusic.ctx) return;
    const now = focusMusic.ctx.currentTime;
    try {
      const chord = preset.chords[0];
      const carrierHz = chordRootToCarrierHz(chord.root);
      if (focusMusic.leftOsc) focusMusic.leftOsc.frequency.setTargetAtTime(carrierHz, now, 0.3);
      if (focusMusic.rightOsc) focusMusic.rightOsc.frequency.setTargetAtTime(carrierHz + preset.hz, now, 0.3);
      if (focusMusic.binauralGain) focusMusic.binauralGain.gain.setTargetAtTime(preset.binauralMix, now, 0.25);
      if (focusMusic.shimmerOsc) focusMusic.shimmerOsc.frequency.setTargetAtTime(carrierHz * 2, now, 0.3);
      if (focusMusic.shimmerLfo) focusMusic.shimmerLfo.frequency.setTargetAtTime(preset.hz, now, 0.25);
      if (focusMusic.shimmerLfoGain) focusMusic.shimmerLfoGain.gain.setTargetAtTime(preset.shimmerModDepth * 0.25, now, 0.25);
      if (focusMusic.toneFilter) focusMusic.toneFilter.frequency.setTargetAtTime(preset.brightness * 1.6, now, 0.3);
      if (focusMusic.reverbGain) focusMusic.reverbGain.gain.setTargetAtTime(preset.reverbMix * 0.78, now, 0.3);
      // Start fresh musical phrase on the new preset's progression
      focusMusic.stepIndex = 0;
      focusMusic.chordIndex = 0;
      focusMusic.lastMelodyIdx = 3;
      focusMusic.nextStepTime = now + 0.08;
    } catch (_) { }
  }

  function teardownFocusMusicNodes() {
    if (focusMusic.schedulerId) {
      clearInterval(focusMusic.schedulerId);
      focusMusic.schedulerId = null;
    }
    try {
      if (focusMusic.leftOsc) focusMusic.leftOsc.stop();
      if (focusMusic.rightOsc) focusMusic.rightOsc.stop();
      if (focusMusic.shimmerOsc) focusMusic.shimmerOsc.stop();
      if (focusMusic.shimmerLfo) focusMusic.shimmerLfo.stop();
      if (focusMusic.ctx && focusMusic.ctx.state !== 'closed') {
        focusMusic.ctx.close().catch(() => { });
      }
    } catch (_) { }
    focusMusic.ctx = null;
    focusMusic.masterGain = null;
    focusMusic.duckGain = null;
    focusMusic.pauseGain = null;
    focusMusic.musicBus = null;
    focusMusic.toneFilter = null;
    focusMusic.reverbGain = null;
    focusMusic.delayGain = null;
    focusMusic.binauralGain = null;
    focusMusic.leftOsc = null;
    focusMusic.rightOsc = null;
    focusMusic.shimmerOsc = null;
    focusMusic.shimmerLfo = null;
    focusMusic.shimmerLfoGain = null;
    focusMusic.shimmerGain = null;
    focusMusic.isPlaying = false;
  }

  function stopFocusMusic(resetToggle = false) {
    if (focusMusic.unduckTimer) {
      clearTimeout(focusMusic.unduckTimer);
      focusMusic.unduckTimer = null;
    }
    if (focusMusic.stopTimer) {
      clearTimeout(focusMusic.stopTimer);
      focusMusic.stopTimer = null;
    }
    if (resetToggle) {
      state.musicEnabled = false;
      updateFocusMusicUI();
    }
    if (!focusMusic.isPlaying || !focusMusic.ctx) return;

    try {
      const now = focusMusic.ctx.currentTime;
      if (focusMusic.masterGain) {
        focusMusic.masterGain.gain.setTargetAtTime(0.0001, now, 0.12);
      }
      focusMusic.stopTimer = setTimeout(() => {
        focusMusic.stopTimer = null;
        if (!state.musicEnabled) {
          teardownFocusMusicNodes();
        }
      }, 450);
    } catch (_) {
      teardownFocusMusicNodes();
    }
  }

  const FOCUS_MUSIC_DUCK_GAIN = 0.18; // Drops to ~18% (15-20%) while Jerry speaks or listens

  function isJerryBusySpeakingOrListening() {
    return Boolean(
      state.isSpeaking ||
      state.speechQueue.length > 0 ||
      (state.noelState && state.noelState !== 'idle') ||
      focusMusic.isListeningBoxActive ||
      state.cmdConfirmOpen ||
      state.intervalWizardOpen ||
      state.allDoneOpen
    );
  }

  function syncFocusMusicDucking() {
    setFocusMusicDucked(isJerryBusySpeakingOrListening());
  }

  // Smoothly lowers focus music to ~18% while Jerry speaks or listens, then restores it right after
  function setFocusMusicDucked(ducked) {
    if (focusMusic.unduckTimer) {
      clearTimeout(focusMusic.unduckTimer);
      focusMusic.unduckTimer = null;
    }
    if (ducked) {
      focusMusic.isDucked = true;
      if (!focusMusic.isPlaying || !focusMusic.ctx || !focusMusic.duckGain) return;
      try {
        const now = focusMusic.ctx.currentTime;
        focusMusic.duckGain.gain.cancelScheduledValues(now);
        focusMusic.duckGain.gain.setTargetAtTime(FOCUS_MUSIC_DUCK_GAIN, now, 0.06);
      } catch (_) { }
    } else {
      // Short grace window so multi-sentence replies or speak->listen handoffs stay smoothly lowered
      focusMusic.unduckTimer = setTimeout(() => {
        focusMusic.unduckTimer = null;
        if (isJerryBusySpeakingOrListening()) return;
        focusMusic.isDucked = false;
        if (!focusMusic.isPlaying || !focusMusic.ctx || !focusMusic.duckGain) return;
        try {
          const now = focusMusic.ctx.currentTime;
          focusMusic.duckGain.gain.cancelScheduledValues(now);
          focusMusic.duckGain.gain.setTargetAtTime(1.0, now, 0.22);
        } catch (_) { }
      }, 220);
    }
  }

  function setFocusMusicPaused(paused) {
    focusMusic.isPausedForTimer = paused;
    if (!focusMusic.isPlaying || !focusMusic.ctx || !focusMusic.pauseGain) return;
    try {
      const now = focusMusic.ctx.currentTime;
      focusMusic.pauseGain.gain.cancelScheduledValues(now);
      focusMusic.pauseGain.gain.setTargetAtTime(paused ? 0.0001 : 1.0, now, paused ? 0.14 : 0.28);
    } catch (_) { }
  }

  function updateVoiceModeUI() {
    if (el.voiceModeBtn) {
      el.voiceModeBtn.classList.toggle('active', state.voiceMode);
      el.voiceModeBtn.setAttribute('aria-pressed', String(state.voiceMode));
    }
    if (el.voiceModeLabel) {
      el.voiceModeLabel.textContent = state.voiceMode ? 'Voice: ON' : 'Voice: OFF';
    }
  }

  function updateMicModeUI() {
    if (el.micModeBtn) {
      el.micModeBtn.classList.toggle('active', state.micMode);
      el.micModeBtn.setAttribute('aria-pressed', String(state.micMode));
    }
    if (el.micModeLabel) {
      el.micModeLabel.textContent = state.micMode ? 'Mic: ON' : 'Mic: OFF';
    }
  }

  function updateQuietModeUI() {
    const btn = document.getElementById('quietModeBtn');
    const lbl = document.getElementById('quietModeLabel');
    const qOn = Boolean(state.quietMode);
    if (btn) {
      btn.classList.toggle('active', qOn);
      btn.setAttribute('aria-pressed', String(qOn));
      btn.style.background = qOn ? '#fef3c7' : '';
      btn.style.color = qOn ? '#b45309' : '';
      btn.style.borderColor = qOn ? '#f59e0b' : '';
    }
    if (lbl) {
      lbl.textContent = qOn ? 'Quiet: ON' : 'Quiet: OFF';
    }
  }

  function toggleQuietMode() {
    state.quietMode = !state.quietMode;
    try { localStorage.setItem('focuskeep_quiet_mode', state.quietMode ? '1' : '0'); } catch (_) { }
    if (state.quietMode) {
      state._micWasOnBeforeQuiet = Boolean(state.micMode);
      state._voiceWasOnBeforeQuiet = Boolean(state.voiceMode);
      if (state.micMode) {
        state.micMode = false;
        if (typeof updateMicModeUI === 'function') updateMicModeUI();
      }
      if (state.voiceMode) {
        state.voiceMode = false;
        if (typeof updateVoiceModeUI === 'function') updateVoiceModeUI();
      }
      if (typeof resetNoelSession === 'function') resetNoelSession();
      if (typeof stopVadMonitor === 'function') stopVadMonitor();
      showToast('Quiet mode ON — only scheduled announcements will speak.', '🔕');
    } else {
      if (state._micWasOnBeforeQuiet) {
        state.micMode = true;
        if (typeof updateMicModeUI === 'function') updateMicModeUI();
        if (state.view === 'focus' && typeof startVadMonitor === 'function') startVadMonitor();
      }
      if (state._voiceWasOnBeforeQuiet) {
        state.voiceMode = true;
        if (typeof updateVoiceModeUI === 'function') updateVoiceModeUI();
      }
      showToast('Quiet mode OFF — all alerts and wake word restored.', '🔔');
    }
    updateQuietModeUI();
    syncPipMiniTimer();
  }

  function updateFocusMusicUI() {
    const preset = getActiveFocusPreset();
    if (el.focusMusicBtn) {
      el.focusMusicBtn.classList.toggle('active', state.musicEnabled);
      el.focusMusicBtn.setAttribute('aria-pressed', String(state.musicEnabled));
    }
    if (el.focusMusicLabel) {
      el.focusMusicLabel.textContent = state.musicEnabled
        ? `Music: ${preset.shortLabel}`
        : 'Music: OFF';
    }
    if (el.focusMusicToggle) {
      el.focusMusicToggle.checked = state.musicEnabled;
    }
    if (el.focusMusicToggleTitle) {
      el.focusMusicToggleTitle.textContent = state.musicEnabled
        ? `Focus Music is ON (${preset.name} · ${preset.shortLabel})`
        : 'Focus Music is OFF';
    }
    if (el.focusMusicVolume) {
      el.focusMusicVolume.value = String(state.musicVolume);
    }
    if (el.focusMusicVolumeValue) {
      el.focusMusicVolumeValue.textContent = `${state.musicVolume}%`;
    }
    const presetCards = document.querySelectorAll('#musicPresetList .music-preset-card[data-preset]');
    presetCards.forEach((card) => {
      const isSelected = card.getAttribute('data-preset') === preset.id;
      card.classList.toggle('active', isSelected);
      card.setAttribute('aria-pressed', String(isSelected));
    });
  }
  document.addEventListener('mouseover', (e) => {
    const target = e.target && e.target.closest ? e.target.closest('[data-hover-key]') : null;
    if (target) {
      showScheduleHoverCard(target.getAttribute('data-hover-key'), e.clientX, e.clientY);
    } else {
      hideScheduleHoverCard();
    }
  });
  document.addEventListener('mousemove', (e) => {
    const target = e.target && e.target.closest ? e.target.closest('[data-hover-key]') : null;
    if (target) {
      positionScheduleHoverCard(e.clientX, e.clientY);
    }
  });

  if (el.remainingDisplay) {
    el.remainingDisplay.style.cursor = 'pointer';
    el.remainingDisplay.removeAttribute('title');
    el.remainingDisplay.addEventListener('click', () => {
      state.timerDisplayMode = state.timerDisplayMode === 'checkpoint' ? 'total' : 'checkpoint';
      updateFocusNumbers(getCurrentElapsedMs());
      syncPipMiniTimer();
    });
  }
  if (el.pipTimerBtn) {
    el.pipTimerBtn.addEventListener('click', openPipMiniTimer);
  }

  loadState();
  loadLearnedCommands();
  loadMainNote();
  populateTimezones();
  bindEvents();
  connectServerVoiceEvents();
  (function initNoteAtMention() {
    const ta = document.getElementById('taskNoteModalTextarea');
    if (!ta) return;
    let menu = document.getElementById('noteAtMentionMenu');
    if (!menu) {
      menu = document.createElement('div');
      menu.id = 'noteAtMentionMenu';
      menu.className = 'hidden';
      menu.style.cssText = 'position:fixed;z-index:9999;background:#fff;border:1px solid #dadce0;border-radius:8px;box-shadow:0 4px 14px rgba(0,0,0,0.14);max-height:180px;overflow-y:auto;min-width:200px;padding:4px;';
      document.body.appendChild(menu);
    }
    let activeIdx = 0;
    const updateHighlight = () => {
      const btns = menu.querySelectorAll('button');
      btns.forEach((b, i) => {
        b.style.background = i === activeIdx ? '#e8f0fe' : 'transparent';
        if (i === activeIdx) b.scrollIntoView({ block: 'nearest' });
      });
    };
    const hideMenu = () => { menu.classList.add('hidden'); activeIdx = 0; };
    const insertTask = (title, atIdx, caret) => {
      const val = ta.value;
      ta.value = val.slice(0, atIdx) + '@' + title + ' ' + val.slice(caret);
      const pos = atIdx + title.length + 2;
      ta.setSelectionRange(pos, pos);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      hideMenu();
      ta.focus();
    };
    const autoGrow = () => {
      const prevTop = ta.scrollTop;
      ta.style.height = 'auto';
      const maxH = Math.round(window.innerHeight * 0.74);
      ta.style.height = Math.min(ta.scrollHeight, maxH) + 'px';
      ta.scrollTop = ta.selectionStart >= ta.value.length - 1 ? ta.scrollHeight : prevTop;
    };
    ta.addEventListener('focus', autoGrow);
    const syncMenu = () => {
      autoGrow();
      const caret = ta.selectionStart || 0;
      const before = ta.value.slice(0, caret);
      const m = before.match(/(?:^|\s)@([^\s@]*)$/);
      if (!m) { hideMenu(); return; }
      const query = m[1].toLowerCase();
      const atIdx = before.lastIndexOf('@');
      const tasks = getRemainingTasks().filter((t) => t.title.toLowerCase().includes(query));
      if (tasks.length === 0) { hideMenu(); return; }
      menu.innerHTML = '';
      tasks.slice(0, 8).forEach((t) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = t.title;
        btn.style.cssText = 'display:block;width:100%;text-align:left;padding:6px 10px;border:none;background:transparent;cursor:pointer;border-radius:6px;font-size:13px;';
        btn.onmouseenter = () => { btn.style.background = '#f1f3f4'; };
        btn.onmouseleave = () => { btn.style.background = 'transparent'; };
        btn.addEventListener('mousedown', (e) => { e.preventDefault(); insertTask(t.title, atIdx, caret); });
        menu.appendChild(btn);
      });
      const rect = ta.getBoundingClientRect();
      menu.style.left = rect.left + 'px';
      menu.style.width = Math.min(480, rect.width) + 'px';
      menu.style.top = Math.min(window.innerHeight - 190, rect.bottom + 6) + 'px';
      activeIdx = 0;
      updateHighlight();
      menu.classList.remove('hidden');
    };
    ta.addEventListener('keydown', (e) => {
      if (menu.classList.contains('hidden')) return;
      const btns = menu.querySelectorAll('button');
      if (!btns.length) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        activeIdx = (activeIdx + 1) % btns.length;
        updateHighlight();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        activeIdx = (activeIdx - 1 + btns.length) % btns.length;
        updateHighlight();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        btns[activeIdx].dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      } else if (e.key === 'Escape') {
        e.preventDefault();
        hideMenu();
      }
    });
    ta.addEventListener('input', syncMenu);
    ta.addEventListener('click', syncMenu);
    ta.addEventListener('keyup', (e) => {
      if (['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(e.key)) return;
      syncMenu();
    });
    ta.addEventListener('blur', () => setTimeout(hideMenu, 150));
  })();
  renderTasks();
  updateLiveClockAndEndTime();
  setInterval(() => {
    if (state.status !== 'running') updateLiveClockAndEndTime();
  }, 250);
  window.addEventListener('beforeunload', () => {
    if (state.status === 'running') {
      saveTasks();
      saveActiveSessionSnapshot();
    } else if (state.view === 'step2') {
      saveTasks();
      try {
        localStorage.setItem('focuskeep_step2_draft', JSON.stringify({
          totalSeconds: state.totalSeconds || 0,
          timeIntervalSeconds: state.timeIntervalSeconds || 0,
          pinnedEndClock: state.pinnedEndClock || '',
          pinnedEndEpochMs: state.pinnedEndEpochMs || 0,
        }));
      } catch (_) { }
    }
  });
  restoreActiveSessionIfAny();
  if (state.status === 'idle') {
    try {
      const rawDraft = localStorage.getItem('focuskeep_step2_draft');
      if (rawDraft) {
        const draft = JSON.parse(rawDraft);
        const nowMs = Date.now();
        let secs = Number(draft.totalSeconds) || 0;
        if (draft.pinnedEndEpochMs && draft.pinnedEndEpochMs > nowMs + 5000) {
          state.pinnedEndEpochMs = Number(draft.pinnedEndEpochMs);
          state.pinnedEndClock = String(draft.pinnedEndClock || '');
          secs = Math.max(1, Math.round((state.pinnedEndEpochMs - nowMs) / 1000));
        }
        if (secs > 0) {
          state.totalSeconds = secs;
          state.timeIntervalSeconds = Number(draft.timeIntervalSeconds) || 0;
          setHmsInputs(el.totalHoursInput, el.totalMinutesInput, el.totalSecondsInput, state.totalSeconds);
          setHmsInputs(el.timeIntHoursInput, el.timeIntMinutesInput, el.timeIntSecondsInput, state.timeIntervalSeconds);
          setView('step2');
        }
      }
    } catch (_) { }
  }
})();