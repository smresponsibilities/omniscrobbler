"""Fail-closed interpretation of an installed Firefox BFCache fixture snapshot."""


def read_capture(snapshot, expected_count, *, different_from=None):
    """Return evidence only after the expected durable row and active session exist."""
    assert isinstance(snapshot, dict), "Could not read browser ledger stores"
    assert snapshot["q"] == snapshot["r"] == 0, "Synthetic playback must not deliver"
    assert isinstance(snapshot["events"], list) and isinstance(snapshot["sessions"], list)
    arbitration = snapshot["arb"]
    if arbitration is None:
        return False
    assert isinstance(arbitration, dict) and isinstance(arbitration["sessions"], list), (
        "Unexpected arbitration store format"
    )
    sessions = arbitration["sessions"]
    if len(snapshot["events"]) != expected_count or len(sessions) != 1:
        return False
    active = sessions[0]["observation"].get("documentId")
    assert isinstance(active, str) and active, "Active arbitration has no browser document epoch"
    if active == different_from:
        return False
    return snapshot


def wait_for_capture(wait, snapshot, count, stage, *, different_from=None):
    """Poll unready state; include bounded counts, never stored media data, on timeout."""
    status = 'unread'
    result = None

    def ready(_driver=None):
        nonlocal status, result
        value = snapshot()
        if isinstance(value, dict):
            arbitration = value.get("arb")
            sessions = arbitration.get("sessions") if isinstance(arbitration, dict) else None
            status = (f"events={len(value['events'])} durableSessions={len(value['sessions'])} "
                      f"arbitrationSessions={len(sessions) if isinstance(sessions, list) else 'missing'}")
        result = read_capture(value, count, different_from=different_from)
        return result

    try:
        return wait(ready, stage)
    except Exception as failure:
        failure.add_note(f"Firefox BFCache {stage}: {status}; expected {count} History entries")
        raise
