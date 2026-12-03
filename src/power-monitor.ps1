param([int]$ParentPid)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;
public class DisplayWatcher : Form {
    [DllImport("user32.dll", SetLastError=true)] static extern IntPtr RegisterPowerSettingNotification(IntPtr recipient, ref Guid guid, uint flags);
    [DllImport("user32.dll")] static extern bool UnregisterPowerSettingNotification(IntPtr handle);
    IntPtr registration;
    public DisplayWatcher(int parentPid) {
        // 使用当前交互会话的显示状态；不阻止系统息屏或休眠。
        Guid setting = new Guid("2B84C20E-AD23-4DDF-93DB-05FFBD7EFCA5");
        registration = RegisterPowerSettingNotification(Handle, ref setting, 0);
        if (registration == IntPtr.Zero) throw new System.ComponentModel.Win32Exception();
        Console.WriteLine("READY"); Console.Out.Flush();
        Timer timer = new Timer(); timer.Interval = 3000;
        timer.Tick += delegate { try { System.Diagnostics.Process.GetProcessById(parentPid); } catch { Close(); } };
        timer.Start();
    }
    protected override void SetVisibleCore(bool value) { base.SetVisibleCore(false); }
    protected override void WndProc(ref Message m) {
        if (m.Msg == 0x218 && m.WParam.ToInt32() == 0x8013 && m.LParam != IntPtr.Zero) {
            int state = Marshal.ReadInt32(m.LParam, 20);
            Console.WriteLine(state == 0 ? "OFF" : "ON"); Console.Out.Flush();
        }
        base.WndProc(ref m);
    }
    protected override void Dispose(bool disposing) { if (registration != IntPtr.Zero) { UnregisterPowerSettingNotification(registration); registration = IntPtr.Zero; } base.Dispose(disposing); }
}
'@
[System.Windows.Forms.Application]::Run([DisplayWatcher]::new($ParentPid))
