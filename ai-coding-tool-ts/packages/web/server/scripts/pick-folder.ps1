# #231/P02 现代化系统目录选择器（Windows Vista+ IFileOpenDialog / FOS_PICKFOLDERS）
#
# 背景：旧的 System.Windows.Forms.FolderBrowserDialog 是 #125 引入的老式树形窗口（用户明确否定），
# SHBrowseForFolder 同样老旧。这里改用 COM IFileOpenDialog + FOS_PICKFOLDERS 弹现代资源管理器式
# 文件夹选择窗口（地址栏 / 搜索框 / 面包屑 / 列视图）。
#
# 回退策略：
#   1) COM IFileOpenDialog（现代 Vista+ 文件夹窗口）—— 主路径
#   2) OpenFileDialog（现代 Vista+ 文件窗口 + 取所在目录）—— COM 完全不可用时
#   3) FolderBrowserDialog（老式树形）—— 前两者都不可用时的最后兜底
#   注意：**用户点「取消」不属于「COM 不可用」**，此时直接结束，不再连弹后续窗口。
#
# 输出：选中的目录路径写到 stdout（UTF-8 无 BOM）；用户取消时不输出任何内容。
# 本文件必须以 **UTF-8 with BOM** 保存：Windows PowerShell 5.1 对无 BOM 的 .ps1 按 ANSI(GBK) 解码，
# 中文字面量会变成乱码并导致「字符串缺少终止符」语法错误，脚本 100% 无法执行。
$ErrorActionPreference = 'Stop'

$source = @'
using System;
using System.Runtime.InteropServices;

namespace MoFang {
  [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7"), ClassInterface(ClassInterfaceType.None)]
  public class FileOpenDialogClass { }

  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IShellItem {
    void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
    void GetParent(out IShellItem ppsi);
    [PreserveSig] int GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
    void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
    void Compare(IShellItem psi, uint hint, out int piOrder);
  }

  // vtable 顺序必须与 shobjidl.h 的 IModalWindow/IFileDialog 完全一致（缺一即栈失衡）。
  // SDK 全部标 STDMETHODCALLTYPE（stdcall），C# ComImport + InterfaceIsIUnknown 默认即 stdcall。
  [ComImport, Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IFileDialog {
    [PreserveSig] int Show(IntPtr hwndOwner);
    void SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
    void SetFileTypeIndex(uint iFileType);
    void GetFileTypeIndex(out uint piFileType);
    void Advise(IntPtr pfde, out uint pdwCookie);
    void Unadvise(uint dwCookie);
    void SetOptions(uint fos);
    void GetOptions(out uint fos);
    void SetDefaultFolder(IntPtr psi);
    void SetFolder(IntPtr psi);
    void GetFolder(out IntPtr ppsi);
    void GetCurrentSelection(out IntPtr ppsi);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
    void GetFileName(out IntPtr pszName);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
    void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
    void GetResult(out IShellItem ppsi);
    void AddPlace(IntPtr psi, int fdap);
    void SetDefaultExtension([MarshalAs(UnmanagedType.LPWStr)] string pszDefaultExtension);
    void Close(int hr);
    void SetClientGuid(ref Guid guid);
    void ClearClientData();
    void SetFilter(IntPtr pFilter);
  }

  public static class FolderPicker {
    // FOS_PICKFOLDERS(0x20) | FOS_FORCEFILESYSTEM(0x40) | FOS_NOCHANGEDIR(0x8) | FOS_PATHMUSTEXIST(0x800)
    private const uint Options = 0x20 | 0x40 | 0x8 | 0x800;

    /// 返回值约定（#232 审核修正）：
    ///   ""      = 用户主动取消（不是错误，不触发任何回退）
    ///   非空    = 选中的目录路径
    ///   抛异常  = COM 不可用（由 PowerShell 侧捕获后决定是否回退）
    public static string Pick() {
      IFileDialog dlg = null;
      IShellItem item = null;
      try {
        dlg = (IFileDialog)new FileOpenDialogClass();
        dlg.SetOptions(Options);
        dlg.SetTitle("选择本地文件夹");
        dlg.SetOkButtonLabel("选择文件夹");
        int hr = dlg.Show(IntPtr.Zero);
        // Show 返回 HRESULT：S_OK(0)=用户已选择；0x800704C7 = ERROR_CANCELLED = 用户取消
        if (hr != 0) return "";
        dlg.GetResult(out item);
        string path;
        if (item != null && item.GetDisplayName(0x80058000, out path) == 0 && !string.IsNullOrEmpty(path)) {
          return path;
        }
        return "";
      } finally {
        if (item != null) { try { Marshal.ReleaseComObject(item); } catch { } }
        if (dlg != null) {
          try { dlg.Close(0); } catch { }
          try { Marshal.ReleaseComObject(dlg); } catch { }
        }
      }
    }
  }
}
'@

$picked = $null
$comFailed = $false
$cancelled = $false
try {
  Add-Type -TypeDefinition $source -Language CSharp -ErrorAction Stop | Out-Null
  $picked = [MoFang.FolderPicker]::Pick()
  if ($null -ne $picked -and $picked.Trim() -eq '') { $cancelled = $true }
}
catch {
  # 异常 = COM 不可用（Add-Type 失败 / 平台不支持），此时才允许回退
  $comFailed = $true
  $picked = $null
}

# 回退 1：OpenFileDialog（Vista+ 现代文件窗口，取所在目录）
if ($comFailed -and -not $cancelled -and -not $picked) {
  try {
    Add-Type -AssemblyName System.Windows.Forms | Out-Null
    $d = New-Object System.Windows.Forms.OpenFileDialog
    $d.Title = '选择本地文件夹（进入目标目录后点「打开」）'
    $d.ValidateNames = $false
    $d.CheckFileExists = $false
    $d.CheckPathExists = $true
    $d.FileName = '选择当前文件夹'
    $d.Filter = '文件夹|*.*'
    if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
      $dir = Split-Path -Path $d.FileName -Parent
      if ($dir -and (Test-Path -LiteralPath $dir)) { $picked = $dir }
    }
  } catch { }
}

# 回退 2：FolderBrowserDialog（老式树形，最后兜底）
if ($comFailed -and -not $cancelled -and -not $picked) {
  try {
    Add-Type -AssemblyName System.Windows.Forms | Out-Null
    $d = New-Object System.Windows.Forms.FolderBrowserDialog
    $d.Description = '选择工作目录'
    $d.ShowNewFolderButton = $true
    if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { $picked = $d.SelectedPath }
  } catch { }
}

if ($picked) {
  # 用 OpenStandardOutput 直接写 UTF-8 字节，避免依赖 console 代码页（无 BOM）
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($picked)
  $stdout = [Console]::OpenStandardOutput()
  $stdout.Write($bytes, 0, $bytes.Length)
  $stdout.Flush()
}
