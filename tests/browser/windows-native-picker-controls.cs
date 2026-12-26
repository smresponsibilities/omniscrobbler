// Targeted native controls for the real Shell Common Item Dialog. No global input.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class OmniShellPicker
{
    private const uint SetText = 0x000C, GetText = 0x000D, ButtonClick = 0x00F5;
    private const uint BlockAndAbortIfHung = 0x0003;
    private const int ConfirmId = 1, FilenameBoxId = 1148, ClassicEditId = 1152;
    private const int ReadOnlyEdit = 0x800, StyleIndex = -16;
    private const int MaxWindows = 700, MaxPath = 1024;

    private delegate bool EnumChildProc(IntPtr window, IntPtr unused);

    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr root, EnumChildProc each, IntPtr unused);
    [DllImport("user32.dll")] private static extern bool IsChild(IntPtr root, IntPtr child);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr window);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr window, uint flags);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll")] private static extern IntPtr GetDlgItem(IntPtr window, int id);
    [DllImport("user32.dll")] private static extern int GetDlgCtrlID(IntPtr window);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] private static extern int GetWindowLong(IntPtr window, int index);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr window, StringBuilder value, int size);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr window, StringBuilder value, int size);
    [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW", CharSet = CharSet.Unicode)]
    private static extern IntPtr SendTextMessage(IntPtr window, uint message, UIntPtr size, string value,
        uint flags, uint timeout, out UIntPtr result);
    [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW", CharSet = CharSet.Unicode)]
    private static extern IntPtr ReadTextMessage(IntPtr window, uint message, UIntPtr size, StringBuilder value,
        uint flags, uint timeout, out UIntPtr result);
    [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW")]
    private static extern IntPtr SendButtonMessage(IntPtr window, uint message, UIntPtr wParam, IntPtr lParam,
        uint flags, uint timeout, out UIntPtr result);

    private static string ClassOf(IntPtr window)
    {
        var name = new StringBuilder(64);
        return GetClassName(window, name, name.Capacity) > 0 ? name.ToString() : "";
    }

    private static uint OwnerOf(IntPtr window)
    {
        uint process;
        GetWindowThreadProcessId(window, out process);
        return process;
    }

    private static bool Equal(string first, string second)
    {
        return String.Equals(first, second, StringComparison.OrdinalIgnoreCase);
    }

    private static bool LivePicker(IntPtr picker, IntPtr ownerWindow, uint pickerProcess, uint ownerProcess)
    {
        if (picker == IntPtr.Zero || ownerWindow == IntPtr.Zero || pickerProcess == 0 || ownerProcess == 0 ||
            GetForegroundWindow() != picker || OwnerOf(picker) != pickerProcess ||
            GetAncestor(picker, 3) != ownerWindow || OwnerOf(ownerWindow) != ownerProcess ||
            !IsWindowVisible(picker) || !Equal(ClassOf(picker), "#32770")) return false;
        var caption = new StringBuilder(80);
        GetWindowText(picker, caption, caption.Capacity); // top-level caption, never a remote edit value
        var text = caption.ToString();
        return Equal(text, "Select the extension directory") || Equal(text, "Select the extension directory.");
    }

    private static bool OwnedChild(IntPtr picker, IntPtr child, uint process)
    {
        return child != IntPtr.Zero && IsChild(picker, child) &&
            IsWindowVisible(child) && OwnerOf(child) == process;
    }

    public static bool FilenameRole(string controlClass, int id, bool inFilenameHost, bool direct)
    {
        // Prefer the standard Shell filename host. Classic edt1 is accepted only as a direct control.
        return Equal(controlClass, "Edit") && (id == FilenameBoxId || inFilenameHost || (id == ClassicEditId && direct));
    }

    public static bool ConfirmRole(string controlClass, int id, string caption)
    {
        return Equal(controlClass, "Button") && id == ConfirmId &&
            Equal((caption ?? "").Replace("&", "").Trim(), "Select Folder");
    }

    public sealed class Inventory
    {
        public int Win32Windows;
        public int Win32Edits;
        public int Win32Hosts;
        public bool Complete;
        public readonly List<IntPtr> Fields = new List<IntPtr>();
        public IntPtr Confirm;
    }

    private static bool IsFilenameHost(IntPtr node)
    {
        string name = ClassOf(node);
        return Equal(name, "FileNameControlHost") || (GetDlgCtrlID(node) == FilenameBoxId &&
            (Equal(name, "ComboBox") || Equal(name, "ComboBoxEx32") || Equal(name, "DUIViewWndClassName")));
    }

    private static bool FilenameControl(IntPtr picker, IntPtr edit, uint process)
    {
        if (!OwnedChild(picker, edit, process) || !IsWindowEnabled(edit) ||
            (GetWindowLong(edit, StyleIndex) & ReadOnlyEdit) != 0) return false;
        string name = ClassOf(edit);
        if (!Equal(name, "Edit")) return false;
        int id = GetDlgCtrlID(edit);
        IntPtr parent = GetAncestor(edit, 1);
        bool direct = parent == picker, inHost = false;
        for (int depth = 0; depth < 24 && parent != picker && parent != IntPtr.Zero; depth++)
        {
            if (OwnerOf(parent) != process) return false;
            inHost |= IsFilenameHost(parent);
            parent = GetAncestor(parent, 1);
        }
        return parent == picker && FilenameRole(name, id, inHost, direct);
    }

    private static string ReadText(IntPtr handle, int length)
    {
        var value = new StringBuilder(length + 1);
        UIntPtr result;
        if (ReadTextMessage(handle, GetText, (UIntPtr)(length + 1), value, BlockAndAbortIfHung, 750, out result)
            == IntPtr.Zero || result.ToUInt64() >= (ulong)length) return null;
        return value.ToString();
    }

    private static bool ConfirmControl(IntPtr picker, IntPtr control, uint process)
    {
        return OwnedChild(picker, control, process) && GetDlgItem(picker, ConfirmId) == control &&
            ConfirmRole(ClassOf(control), GetDlgCtrlID(control), ReadText(control, 80));
    }

    public static Inventory Discover(IntPtr picker, IntPtr ownerWindow, uint pickerProcess, uint ownerProcess)
    {
        var result = new Inventory();
        if (!LivePicker(picker, ownerWindow, pickerProcess, ownerProcess)) return result;
        var windows = new List<IntPtr>();
        EnumChildWindows(picker, delegate(IntPtr handle, IntPtr unused)
        {
            windows.Add(handle);
            return windows.Count < MaxWindows;
        }, IntPtr.Zero);
        result.Win32Windows = windows.Count;
        if (windows.Count >= MaxWindows) return result;
        foreach (IntPtr handle in windows)
        {
            // Only inventory stable role counts, never captions, filesystem paths or HWNDs.
            if (!OwnedChild(picker, handle, pickerProcess)) continue;
            if (IsFilenameHost(handle)) result.Win32Hosts++;
            if (Equal(ClassOf(handle), "Edit")) result.Win32Edits++;
            if (FilenameControl(picker, handle, pickerProcess)) result.Fields.Add(handle);
        }
        IntPtr button = GetDlgItem(picker, ConfirmId);
        if (ConfirmControl(picker, button, pickerProcess)) result.Confirm = button;
        result.Complete = LivePicker(picker, ownerWindow, pickerProcess, ownerProcess);
        return result;
    }

    public static bool SetPath(IntPtr picker, IntPtr ownerWindow, uint pickerProcess, uint ownerProcess,
        IntPtr field, IntPtr button, string path)
    {
        Inventory controls = Discover(picker, ownerWindow, pickerProcess, ownerProcess);
        if (!controls.Complete || controls.Fields.Count != 1 || controls.Fields[0] != field ||
            controls.Confirm != button || String.IsNullOrEmpty(path) || path.Length >= MaxPath ||
            !LivePicker(picker, ownerWindow, pickerProcess, ownerProcess) ||
            !FilenameControl(picker, field, pickerProcess)) return false;
        UIntPtr result;
        return SendTextMessage(field, SetText, UIntPtr.Zero, path, BlockAndAbortIfHung, 750, out result) != IntPtr.Zero &&
            result != UIntPtr.Zero && Equal(ReadText(field, MaxPath), path);
    }

    public static bool ConfirmPath(IntPtr picker, IntPtr ownerWindow, uint pickerProcess, uint ownerProcess,
        IntPtr field, IntPtr button, string path)
    {
        Inventory controls = Discover(picker, ownerWindow, pickerProcess, ownerProcess);
        if (!controls.Complete || controls.Fields.Count != 1 || controls.Fields[0] != field ||
            controls.Confirm != button || !IsWindowEnabled(button) ||
            !Equal(ReadText(field, MaxPath), path) ||
            !LivePicker(picker, ownerWindow, pickerProcess, ownerProcess) ||
            !ConfirmControl(picker, button, pickerProcess) || !IsWindowEnabled(button) ||
            !LivePicker(picker, ownerWindow, pickerProcess, ownerProcess)) return false;
        UIntPtr result;
        // If this action is indeterminate, the caller fails closed and never retries it.
        return SendButtonMessage(button, ButtonClick, UIntPtr.Zero, IntPtr.Zero,
            BlockAndAbortIfHung, 2000, out result) != IntPtr.Zero;
    }

    public static bool SelfTest()
    {
        return FilenameRole("Edit", 1148, false, false) && FilenameRole("Edit", 1152, false, true) &&
            FilenameRole("Edit", 1001, true, false) && !FilenameRole("Edit", 1001, false, false) &&
            !FilenameRole("Edit", 1152, false, false) && !FilenameRole("ComboBox", 1148, false, true) &&
            ConfirmRole("Button", 1, "&Select Folder") && !ConfirmRole("Button", 1, "Cancel") &&
            !ConfirmRole("Button", 1, "") && !ConfirmRole("Button", 2, "Select Folder") &&
            !ConfirmRole("Edit", 1, "Select Folder");
    }
}
