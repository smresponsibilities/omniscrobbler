#!/usr/bin/env bash
set -euo pipefail

case ${1-} in
  consent) journeys=(
      pdf-visibility private-capture video-bfcache history-clear-confirmation
      history-delete-claim thresholds-cross-tab site-policy-cross-tab music-clear-review
      popup-lookup-policy completion-lookup-policy now-playing-policy confirmation-policy
      confirmation-review cancel-review
    );;
  local-data) journeys=(
      journal-edition-review journal-activity-undo journal-bulk-review journal-session-review
      journal-relationship-review journal-work-form journal-progress-intent journal-progress-removal
      history-edit-review alternate-resume-cross-tab library-history-retire library-link-review
      library-private-delete-review learning-delete-review learning-draft-recovery sites-first-use-reflow
      manual-history-draft debug-log-privacy cleanup-rule-review
    );;
  *) echo "Expected an exact Firefox acceptance group: consent or local-data" >&2; exit 2;;
esac

candidate="$(git rev-parse HEAD)"
evidence="$GITHUB_WORKSPACE/.output/omni-test/evidence/firefox-exact-$1"
work="$(mktemp -d "$RUNNER_TEMP/omni-permission-firefox.XXXXXXXX")"
trap 'rm -rf -- "$work"' EXIT
command -v ffmpeg
export GECKODRIVER="${GECKODRIVER:-${GECKOWEBDRIVER:-/usr/local/share/gecko_driver}/geckodriver}"
export FIREFOX_BINARY="${FIREFOX_BINARY:-$(command -v firefox)}"
export E2_EXPECTED_FIREFOX_VERSION="$("$FIREFOX_BINARY" --version | sed -n 's/^Mozilla Firefox \([0-9.]*\).*$/\1/p')"
test -x "$GECKODRIVER"
test -n "$E2_EXPECTED_FIREFOX_VERSION"
if [[ "$1" == consent ]]; then
  "${E2_PYTHON:-$RUNNER_TEMP/omni-ui-python/bin/python}" -B tests/browser/firefox_lookup_policy_test.py
fi
pnpm lab verify firefox --expected "$candidate"
node scripts/release-verify.mjs --pack firefox .output/firefox-mv3 "$work/candidate.zip"
export MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1 SE_AVOID_STATS=true
export E2_RELEASE_SOURCE_SHA="$candidate" E2_FIREFOX_RELEASE_ARCHIVE="$work/candidate.zip"
export E2_BUILD_STAMP="$GITHUB_WORKSPACE/.output/omni-test/firefox.json"
zip_sha="$(sha256sum "$work/candidate.zip" | cut -d ' ' -f 1)"
mkdir -p "$evidence"
failed=0
for journey in "${journeys[@]}"; do
  # Fresh native browser and complete served inventory per journey.
  # No real provider destinations. Closed-proxy catalog journeys use
  # synthetic account state, never evidence of native provider consent.
  mkdir -p "$work/$journey/home" "$work/$journey/tmp"
  if ! pnpm lab verify firefox --expected "$candidate"; then
    printf 'Checkout or package changed before %s\n' "$journey" >&2
    exit 1
  fi
  if ! HOME="$work/$journey/home" TMPDIR="$work/$journey/tmp" \
      E2_JOURNEY="$journey" E2_FIREFOX_RELEASE_REPORT="$evidence/$journey.json" \
      E2_SITE_FIRST_USE_VISUAL_DIR="$evidence/sites-first-use" \
      "${E2_PYTHON:-$RUNNER_TEMP/omni-ui-python/bin/python}" tests/browser/manga-release-firefox.py; then
    printf 'Native Firefox journey failed: %s\n' "$journey" >&2
    failed=1
    continue
  fi
  if ! jq -e --arg sha "$candidate" --arg archive "$zip_sha" --arg version "$E2_EXPECTED_FIREFOX_VERSION" \
      --arg journey "$journey" --slurpfile build "$E2_BUILD_STAMP" \
      '(.sha == $sha and .archiveSha256 == $archive and .browserVersion == $version and
        .status == "PASS" and .extensionVersion == $build[0].version and
        .members == ($build[0].files | length) and .memberDigest == $build[0].digest and
        .queueRows == 0 and .deliveryReceipts == (if $journey == "history-delete-claim" then 1 else 0 end)) and
        (if $journey == "video-bfcache" then
          .scope == "exact-firefox-zip-installed-synthetic-bfcache" and
          .documentIdentity == "native" and .nativeAllow == true and
          .noCaptureBeforeConsent == true and .sameDocumentAfterConsent == true and
          .actualBackRestored == true and .actualForwardRestored == true and
          .originalOccurrenceRetained == true and .deletedOccurrenceStayedDeleted == true and
          .nativeHostRevoked == true and .noCaptureAfterRevocation == true
        elif $journey == "private-capture" then
          .scope == "exact-firefox-zip-synthetic-private-window" and
          .nativePrivatePermissionUnavailable == true and .regularCapturePreserved == true and
          .privateMediaActuallyPlayed == true and .privateHistoryRows == 0 and .privateSessionRows == 0
        elif $journey == "history-clear-confirmation" then
          .scope == "exact-firefox-zip-synthetic-history-clear" and
          .staleRowsPreserved == true and .lateInFlightClaimPreserved == true and
          .activeClaimDisabledClear == true and .reviewedEntireFilteredLedger == true and
          .deletedHistoryRows == 3 and .closedLinkedCheckpoint == true and
          .unrelatedStatePreserved == true
        elif $journey == "history-delete-claim" then
          .scope == "exact-firefox-zip-synthetic-single-history-delete" and
          .lateActiveClaimPreserved == true and .staleOutcomePreserved == true and
          .freshLocalDelete == true and .closedLinkedCheckpoint == true and
          .unrelatedReceiptPreserved == true and .syntheticReceiptRows == 1 and
          .unrelatedCheckpointPreserved == true and .noHostGrants == true
        elif $journey == "thresholds-cross-tab" then
          .scope == "exact-firefox-zip-synthetic-thresholds-concurrency" and
          .unrelatedThresholdsPreserved == true and .fractionalThresholdUnchanged == true and
          .conflictingEditDidNotWrite == true and .conflictingDraftPreserved == true and
          .explicitReloadAndSavePersisted == true and .noHistoryJobsReceiptsOrGrants == true
        elif $journey == "site-policy-cross-tab" then
          .scope == "exact-firefox-zip-synthetic-site-policy-review" and
          .localOnlySurvivedStaleSave == true and .localOnlySurvivedStaleRemove == true and
          .existingOriginSurvivedDuplicateCreate == true and .staleDraftPreserved == true and
          .freshReviewPersisted == true and .freshExplicitRemovalPersisted == true and
          .otherPortPreserved == true and .noHistoryJobsReceiptsOrGrants == true
        elif $journey == "music-clear-review" then
          .scope == "exact-firefox-zip-synthetic-music-clear-review" and
          .lateObservationRetained == true and .originalObservationRetained == true and
          .cancelPreservedBoth == true and .freshCountedClearPersisted == true and
          .importedDataPreserved == true and .captureStayedDisabled == true and
          .noHostGrantsOrScripts == true
        elif $journey == "popup-lookup-policy" then
          .scope == "exact-firefox-zip-synthetic-popup-lookup-policy" and
          .firstConnectBlockedByProxy == true and .localOnlySavedWhileFirstStillHeld == true and
          .secondLookupSuppressedByLocalOnly == true and
          .explicitFreshSearchReachedBothClosedProxyControls == true and
          .keptPendingOccurrence == true and .proxyForwardedNothing == true and
          .syntheticAccountCredentials == true
        elif $journey == "completion-lookup-policy" then
          .scope == "exact-firefox-zip-synthetic-completion-lookup-policy" and
          .nativeTrackingGrant == true and .exactConnector == "plex" and
          .firstConnectHeld == true and .localOnlySavedInFlight == true and
          .secondConnectAfterPolicy == 0 and .durableLocalHistory == true and
          .noNewResolution == true and .freshControlReachedBothCatalogs == true and
          .providerForwarding == 0 and .queuedDeliveries == 0
        elif $journey == "now-playing-policy" then
          .scope == "exact-firefox-zip-synthetic-now-playing-policy" and
          .nativeTrackingAllow == true and .nativeTraktOptInControl == true and
          .localStartedPreserved == true and .localPayloadLookupAttempts == 0 and
          .authorizedTraktLookupAttempts == 1 and .nonOptedSimklLookupAttempts == 0 and
          .providerForwarding == 0 and .noNowPlayingReceipts == true and .localAndControlHistory == true
        elif $journey == "confirmation-policy" then
          .scope == "exact-firefox-zip-synthetic-confirmation-policy" and
          .realPopupConfirmation == true and .connectionReadHeld == true and
          .localOnlySavedBeforeRelease == true and .capturedHistoryAndMappingRetained == true and
          .blockedRetryPreservedReceipt == true and .freshConfirmationAndRetryControls == true and
          .onlyOriginalSyntheticDestination == true and .cleanupRemovedSyntheticJobs == true and
          .closedProxyConnects == 0 and .providerForwarding == 0
        elif $journey == "cleanup-rule-review" then
          .scope == "exact-firefox-zip-synthetic-cleanup-rule-review" and
          .nativeCrossTab == true and .staleDeleteRejected == true and .staleReplacementRejected == true and
          .staleReorderRejected == true and .staleToggleRejected == true and .retainedExactDraft == true and
          .explicitReviewRequired == true and .keyboardReviewFocused == true and .previewMatchedReplacementSlot == true and
          .freshChangesPersisted == true and .nativeAddonRestart == true and .restartChainPreserved == true and
          .noHostGrants == true and .historyRows == 0 and .sessionRows == 0 and
          .closedProxyConnects == 0 and .providerForwarding == 0
        elif $journey == "debug-log-privacy" then
          .scope == "exact-firefox-zip-synthetic-debug-log-privacy" and
          .defaultOff == true and .nativeCrossTab == true and .rawSessionRedactedOnWithdrawal == true and
          .disabledLoggingAlsoRevokedUrls == true and .optInDidNotRestoreOldPaths == true and
          .freshRouteExportedOnlyAfterOptIn == true and .safeLocalDownloads == 5 and
          .reloadKeptScope == true and .keyboardFocusRestored == true and
          .clearPreservedUnrelatedSessionState == true and
          .historyRows == 0 and .sessionRows == 0 and .noHostGrants == true and
          .closedProxyConnects == 0 and .providerForwarding == 0
        elif $journey == "manual-history-draft" then
          .scope == "exact-firefox-zip-synthetic-manual-history-draft" and
          .addDraftRetained == true and .editDraftRetained == true and
          .threeKeyboardSwitchesBlocked == true and .focusReturnedToDraft == true and
          .activeEditorIdentified == true and .noUnintendedWrite == true and
          .explicitSaveAndCancel == true and .unrelatedRowsUnchanged == true and
          .nativeAddonRestart == true and .persistedLocalRows == 3 and .sessionRows == 0 and
          .noHostGrants == true and .closedProxyConnects == 0 and .providerForwarding == 0
        elif $journey == "sites-first-use-reflow" then
          .scope == "exact-firefox-zip-synthetic-sites-first-use-reflow" and
          .nativePopupToSites == true and .firstViewport360 == true and
          (.catalogFinderTopCss | type) == "number" and (.catalogFinderBottomCss | type) == "number" and
          .catalogFinderTopCss >= 0 and .catalogFinderBottomCss > .catalogFinderTopCss and .catalogFinderBottomCss <= 760 and
          .advancedFollowsCatalog == true and .reflow320WithoutHorizontalScroll == true and
          .nativeKeyboardFinderFocused == true and .customScopeDisclosurePreserved == true and
          .noGrantBeforeChoice == true and .nativeSingleSiteDeny == true and .focusReturnedAfterDeny == true and .nativeSingleSiteAllow == true and
          .nativeSingleSiteRevoke == true and .onboardingLinkOpensEmptyHistory == true and
          .ordinaryHistoryRows == 0 and .closedProxyConnects == 0 and .providerForwarding == 0
        elif $journey == "learning-draft-recovery" then
          .scope == "exact-firefox-zip-synthetic-learning-draft-recovery" and
          .nativePeerCourseDeletions == true and .queuedSingleAddRejected == true and .queuedBulkAddRejected == true and
          .exactTitleAndUrlDraftKept == true and .exactPastedLinksDraftKept == true and
          .noAutomaticRetarget == true and .existingReplacementDraftProtected == true and
          .explicitTransferDidNotWrite == true and .explicitSingleAndBulkSavesPassed == true and
          .unrelatedLearningAndHistoryRetained == true and .nativeAddonRestart == true and
          .restartSavedLessonsRetained == true and .ordinaryHistoryRows == 1 and
          .noHostGrants == true and .closedProxyConnects == 0 and .providerForwarding == 0
        elif $journey == "learning-delete-review" then
          .scope == "exact-firefox-zip-synthetic-learning-delete-review" and
          .nativeTwoTabConfirmations == true and .peerCompletionWrittenBeforeStaleRemove == true and
          .peerNewChildWrittenBeforeStaleCourseDelete == true and .staleLessonRemovalRejected == true and
          .staleCourseDeletionRejected == true and .courseDraftKept == true and .nativeCancelHonored == true and
          .freshLessonRemoval == true and .freshCourseDeletion == true and
          .unrelatedCourseProgressAndHistoryRetained == true and .nativeAddonRestart == true and
          .restartLearningStateRetained == true and .ordinaryHistoryRows == 1 and
          .noHostGrants == true and .closedProxyConnects == 0 and .providerForwarding == 0
        elif $journey == "library-private-delete-review" then
          .scope == "exact-firefox-zip-synthetic-library-private-delete-review" and
          .nativeCrossTabConfirmations == true and .nativeQueuedSingleDeleteRejected == true and
          .nativeQueuedBulkClearRejected == true and .newerNotesAndDraftRetained == true and
          .cancelHonored == true and .freshSingleDeleteAndUndo == true and
          .freshBulkClearAndUndo == true and .exactNotesRatingsRemindersAndTagsRetained == true and
          .nativeAddonRestart == true and .restartPrivateDetailsRetained == true and
          .unrelatedHistoryRetained == true and .ordinaryHistoryRows == 1 and
          .noHostGrants == true and .closedProxyConnects == 0 and .providerForwarding == 0
        elif $journey == "library-link-review" then
          .scope == "exact-firefox-zip-synthetic-library-link-review" and
          .nativeLibraryAndJournalTabs == true and .unrelatedJournalChangeKeptDraft == true and
          .newerMappingRetainedThroughReview == true and .reviewDidNotWrite == true and
          .staleEditUndoKeptNewerMapping == true and .freshEditUndoRestoredExactMapping == true and
          .nativeQueuedUnlinkRejected == true and .freshUnlinkUndoRestoredExactMapping == true and
          .nativeQueuedEditionDeletionRejected == true and .deletedEditionDraftKept == true and
          .explicitReplacementSaved == true and .repurposedEditionUndoRejected == true and
          .independentLinkAndPrivateNotesIntact == true and .nativeAddonRestart == true and
          .restartMappingAndEditionRetained == true and .ordinaryHistoryRows == 1 and
          .noHostGrants == true and .closedProxyConnects == 0 and .providerForwarding == 0
        elif $journey == "journal-progress-removal" then
          .scope == "exact-firefox-zip-synthetic-journal-progress-removal" and
          .nativeTwoTabs == true and .nativeQueuedRemoveAfterNewConfirmation == true and
          .newerConfirmationPreserved == true and .cancelLeftChapterUntouched == true and
          .freshChapterUndoExact == true and .sameChapterReplacementPreserved == true and
          .repurposedAudioUndoRejected == true and .freshReadingUndoExact == true and
          .repurposedReadingUndoRejected == true and .unrelatedActivityAndNotesRetained == true and
          .staleUndoMarkPreservedNewerRow == true and .freshUndoMarkRestoredObserved == true and
          .nativeAddonRestart == true and .restartProgressRetained == true and
          .ordinaryHistoryRows == 0 and .closedProxyConnects == 0 and .providerForwarding == 0
        elif $journey == "journal-progress-intent" then
          .scope == "exact-firefox-zip-synthetic-journal-progress-intent" and
          .nativeTwoTabs == true and .nativeEditionDeleteBeforeQueuedWrite == true and
          .markListenedWrongEditionRejected == true and .audiobookBookmarkWrongEditionRejected == true and
          .observedChapterWrongEditionRejected == true and .readingBookmarkWrongEditionRejected == true and
          .visibleFallbackDidNotAuthorizeWrite == true and .allDraftsRetained == true and
          .reviewAloneDidNotWrite == true and .allFreshReviewedWritesPersisted == true and
          .nativeAddonRestart == true and .restartPreservedProgressAndPrivateNotes == true and
          .ordinaryHistoryRows == 0 and .closedProxyConnects == 0 and .providerForwarding == 0
        elif $journey == "journal-work-form" then
          .scope == "exact-firefox-zip-synthetic-journal-work-form" and
          .nativeTwoTabs == true and .actualJournalWriteWait == true and
          .submittedWorkFieldsFrozen == true and .queuedEditProtected == true and
          .conflictingEditRejected == true and .newerPrivateNotePreserved == true and
          .typedDraftPreserved == true and .explicitReviewWithoutWrite == true and
          .freshEditPersisted == true and .deletedEditRejected == true and
          .keptNewDraftWithoutWrite == true and .freshNewIdentityPersisted == true and
          .nativeAddonRestart == true and .restartWorkAndActivityRetained == true and
          .ordinaryHistoryRows == 0 and .closedProxyConnects == 0 and .providerForwarding == 0
        elif $journey == "journal-relationship-review" then
          .scope == "exact-firefox-zip-synthetic-journal-relationship-review" and
          .nativeTwoTabs == true and .actualJournalWriteWait == true and
          .submittedRelationshipFrozen == true and .repurposedTargetRejected == true and
          .deletedTargetRejected == true and .linkDraftRetained == true and
          .explicitReviewWithoutSave == true and .freshReviewedLinksPersisted == true and
          .staleUnlinkEndpointRejected == true and .staleRestoreEndpointRejected == true and
          .freshUnlinkUndoPreservedIdentity == true and .pendingLinkFormRetained == true and
          .nativeAddonRestart == true and .restartGraphRetained == true and
          .unrelatedPrivateDataRetained == true and .ordinaryHistoryRows == 0 and
          .closedProxyConnects == 0 and .providerForwarding == 0
        elif $journey == "journal-session-review" then
          .scope == "exact-firefox-zip-synthetic-journal-session-review" and
          .nativeTwoTabs == true and .actualJournalWriteWait == true and
          .submittedFieldsFrozen == true and .repurposedEditionRejected == true and
          .deletedEditionRejected == true and .deletedWorkRejected == true and
          .draftRetained == true and .explicitReviewWithoutSave == true and
          .freshReviewedSave == true and .nativeAddonRestart == true and
          .restartRecordsRetained == true and .unrelatedPrivateDataRetained == true and
          .ordinaryHistoryRows == 0 and .closedProxyConnects == 0 and .providerForwarding == 0
        elif $journey == "journal-bulk-review" then
          .scope == "exact-firefox-zip-synthetic-journal-bulk-review" and
          .nativeTwoTabs == true and .malformedRowsRejected == true and
          .staleTextRejected == true and .wrongWorkRejected == true and
          .changedEditionRejected == true and .crossTabEditionDriftRejected == true and
          .retainedDraft == true and .freshReviewedBatchPersisted == true and
          .explicitAlternateWorkPersisted == true and .unrelatedJournalDataRetained == true and
          .persistedAfterReload == true and .ordinaryHistoryRows == 0 and
          .closedProxyConnects == 0 and .providerForwarding == 0
        elif $journey == "journal-activity-undo" then
          .scope == "exact-firefox-zip-synthetic-journal-activity-undo" and
          .nativeTwoTabs == true and .freshSessionUndoPersisted == true and
          .freshRelationshipUndoPersisted == true and .staleSessionRemoveRejected == true and
          .staleRelationshipUnlinkRejected == true and .repurposedEditionRestoreRejected == true and
          .replacementRelationshipPreserved == true and .unrelatedPrivateDataAndDraftRetained == true and
          .persistedAfterReload == true and .ordinaryHistoryRows == 0 and
          .closedProxyConnects == 0 and .providerForwarding == 0
        elif $journey == "journal-edition-review" then
          .scope == "exact-firefox-zip-synthetic-journal-edition-review" and
          .nativeTwoTabs == true and .staleUndoRejected == true and .staleSaveRejected == true and
          .staleRemoveRejected == true and .newerEditionAndDraftPreserved == true and
          .explicitContemporaryReview == true and .freshUndoRestored == true and
          .freshRemoveUndoRestored == true and .linkedSessionAndPrivateNotesRetained == true and
          .ordinaryHistoryRows == 0 and .closedProxyConnects == 0 and .providerForwarding == 0
        elif $journey == "cancel-review" then
          .scope == "exact-firefox-zip-synthetic-cancel-review" and
          .nativeMigrationHeld == true and .historyLoadingNotEmpty == true and
          .earlySeedRejectedWithoutWrites == true and .realMarkerCommittedBeforeSeed == true and
          .nativeCrossContext == true and .newerEpisodePreserved == true and
          .rescheduledJobAndAccountPreserved == true and .queueOnlyDriftRejected == true and
          .freshCancellation == true and .unrelatedMutationAllowed == true and
          .historyAndIdentityPreserved == true and .syntheticJobsCleanedUp == true and
          .closedProxyConnects == 0 and .providerForwarding == 0
        elif $journey == "confirmation-review" then
          .scope == "exact-firefox-zip-synthetic-confirmation-review" and
          .nativeMigrationHeld == true and .historyLoadingNotEmpty == true and
          .earlySeedRejectedWithoutWrites == true and .realMarkerCommittedBeforeSeed == true and
          .nativeCrossContext == true and .newerReviewPreserved == true and
          .noStaleTitleExclusion == true and .freshDiscardApplied == true and
          .unitDraftPreserved == true and .freshUnitReviewed == true and
          .newerReleasePreserved == true and .freshReleaseStayedLocal == true and
          .noAdditionalExclusions == true and .closedProxyConnects == 0 and .providerForwarding == 0
        elif $journey == "history-edit-review" then
          .scope == "exact-firefox-zip-synthetic-history-edit-review" and
          .nativeCrossTab == true and .newerEpisodeAndQueuePreserved == true and
          .positionDraftKept == true and .freshPositionApproved == true and
          .destinationAccountPreserved == true and .unrelatedMappedOccurrencePreserved == true and
          .newerLocalMetadataPreserved == true and .metadataDraftKept == true and
          .freshMetadataApprovedLocally == true and .syntheticJobsNeverDue == true and .providerSends == 0
        elif $journey == "alternate-resume-cross-tab" then
          .scope == "exact-firefox-zip-synthetic-alternate-resume" and
          .matchingKindTimestamp == true and .crossTabDeletionInvalidatedSources == true and
          .trustedHistoryDeleteActivated == true and
          .incompatibleTimestampRejected == true and .savedAlternateKept == true and
          .noHostGrants == true and .remainingHistoryRows == 2
        elif $journey == "library-history-retire" then
          .scope == "exact-firefox-zip-synthetic-library-history-retirement" and
          .retiredDeletedLibrarySources == true and .capturedOnlyTitleHidden == true and
          .savedPersonalDetailsPreserved == true and .bothUnsavedDraftsPreserved == true and
          .staleCaptureCannotBeSaved == true and .personalStorageUnchanged == true and
          .noHostGrants == true and .remainingHistoryRows == 0
        elif $journey == "pdf-visibility" then
          .scope == "exact-firefox-zip-synthetic-web-pdf" and
          .hiddenAndClippedPagesExcluded == true and .equalSpreadHeld == true and
          .sameRecordAdvanced == true and .nativeJournalDelete == true and
          .pdfBodyStored == false and .ordinaryHistoryRows == 0
        else false
        end)' "$evidence/$journey.json" >/dev/null; then
    printf 'Missing or invalid exact Firefox receipt: %s\n' "$journey" >&2
    failed=1
  fi
done
pnpm lab verify firefox --expected "$candidate"
exit "$failed"
