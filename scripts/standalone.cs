// SPDX-License-Identifier: GPL-3.0-only
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using Microsoft.Win32.SafeHandles;

internal static class Standalone
{
    private static readonly object Remove = Frontmatter.Remove;
    private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
    private static readonly string[] Flags = { "draft", "unlisted", "stealth" };
    private static readonly HashSet<string> ToolFiles = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
        "AGENTS.md", "README.md", "使用说明.md", "frontmatter使用说明.md", "content\\frontmatter使用说明.md"
    };
    private static string root;

    private sealed class InputError : Exception
    {
        public InputError(string message) : base(message) { }
    }

    private sealed class Options
    {
        public string Directory;
        public bool Recursive = true, Write, DryRun, Interactive, Help;
        public readonly Dictionary<string, object> Changes = new Dictionary<string, object>(StringComparer.Ordinal);
    }

    private sealed class Update
    {
        public string Path, Relative;
        public byte[] Original, Result;
    }

    private static int Main(string[] args)
    {
        Console.OutputEncoding = Console.InputEncoding = new UTF8Encoding(false);
        AppDomain.CurrentDomain.AssemblyResolve += ResolveAssembly;
        try
        {
            Options options = Parse(args);
            if (options.Help) { Help(); return 0; }
            root = Path.GetFullPath(Environment.GetEnvironmentVariable("QFM_ROOT"));
            if (options.Interactive && !Prompt(options)) return 0;
            Run(options);
            return 0;
        }
        catch (OperationCanceledException) { Console.WriteLine("已取消，文件未修改。"); return 130; }
        catch (InputError error) { Console.Error.WriteLine("错误：" + error.Message); return 1; }
        catch (Exception error) { Console.Error.WriteLine("无法完成操作：" + error.GetType().Name); return 1; }
        finally
        {
            if (args.Length == 0 && !Console.IsInputRedirected)
            {
                Console.Write("按 Enter 键退出…");
                Console.ReadLine();
            }
        }
    }

    private static Assembly ResolveAssembly(object sender, ResolveEventArgs args)
    {
        if (new AssemblyName(args.Name).Name != "YamlDotNet") return null;
        using (var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("YamlDotNet.dll"))
        using (var bytes = new MemoryStream()) { resource.CopyTo(bytes); return Assembly.Load(bytes.ToArray()); }
    }

    private static void Help()
    {
        Console.WriteLine(@"Quartz 属性批处理（单文件版，无需 Node.js）
用法：frontmatter.bat [文件夹] [选项]
  --draft|--unlisted|--stealth true|false|keep|remove
  --password TEXT | --password-env NAME | --clear-password
  --no-recursive                    只处理所选文件夹
  --dry-run | --write               只预览（默认）或备份后写入
  --interactive                     使用交互菜单
  --help, -h                        显示帮助
双击 BAT 或只传入文件夹可进入交互模式。相对路径从 BAT 所在目录计算。");
        PrintLicenseNotice();
    }

    private static void PrintLicenseNotice()
    {
        Console.WriteLine("Copyright (C) 2026 quartz-frontmatter-batch contributors");
        Console.WriteLine("可按 GPL-3.0-only 条款分发；本工具不提供担保。完整条款见 LICENSE 或 BAT 内的许可证文字。");
    }

    private static Options Parse(string[] args)
    {
        var result = new Options();
        bool afterSeparator = false, passwordSeen = false;
        for (int i = 0; i < args.Length; i++)
        {
            string arg = args[i];
            if (!afterSeparator)
            {
                if (arg == "--") { afterSeparator = true; continue; }
                if (arg == "--help" || arg == "-h") { result.Help = true; continue; }
                if (arg == "--write") { result.Write = true; continue; }
                if (arg == "--dry-run") { result.DryRun = true; continue; }
                if (arg == "--interactive") { result.Interactive = true; continue; }
                if (arg == "--no-recursive") { result.Recursive = false; continue; }
                if (arg.StartsWith("-", StringComparison.Ordinal))
                {
                    int equals = arg.IndexOf('=');
                    string name = equals < 0 ? arg : arg.Substring(0, equals);
                    if (!name.StartsWith("--", StringComparison.Ordinal)) throw new InputError("未知选项，请运行 --help。");
                    string field = name.Substring(2);
                    bool password = field == "password" || field == "password-env" || field == "clear-password";
                    if (!password && !Flags.Contains(field)) throw new InputError("未知选项，请运行 --help。");
                    if (password)
                    {
                        if (passwordSeen) throw new InputError("--password、--password-env、--clear-password 只能选择一个。");
                        passwordSeen = true;
                        if (field == "clear-password" && equals < 0) { result.Changes["password"] = Remove; continue; }
                        if (field == "clear-password") throw new InputError("--clear-password 不接受值。");
                    }
                    string value = equals >= 0 ? arg.Substring(equals + 1) : ++i < args.Length ? args[i] : null;
                    if (value == null || (equals < 0 && value.StartsWith("--", StringComparison.Ordinal))) throw new InputError("缺少 " + name + " 的值。");
                    if (password)
                    {
                        if (field == "password-env") value = Environment.GetEnvironmentVariable(value);
                        if (String.IsNullOrEmpty(value)) throw new InputError("密码不能为空；如需清除，请使用 --clear-password。");
                        result.Changes["password"] = value;
                    }
                    else if (value == "keep") result.Changes.Remove(field);
                    else if (value == "remove") result.Changes[field] = Remove;
                    else if (value == "true" || value == "false") result.Changes[field] = value == "true";
                    else throw new InputError(name + " 只接受 true、false、keep、remove。");
                    continue;
                }
            }
            if (result.Directory != null) throw new InputError("一次只能指定一个文件夹；含空格的路径请加引号。");
            result.Directory = arg;
        }
        if (result.Write && result.DryRun) throw new InputError("--write 和 --dry-run 不能同时使用。");
        result.Interactive |= args.Length == 0 || (args.Length == 1 && result.Directory != null);
        return result;
    }

    private static string ReadLine()
    {
        string line = Console.ReadLine();
        if (line == null) throw new OperationCanceledException();
        return line.Trim();
    }

    private static int Choose(string prompt, int max)
    {
        while (true)
        {
            Console.Write(prompt);
            string answer = ReadLine();
            if (answer.Length == 0) return 0;
            int choice;
            if (Int32.TryParse(answer, out choice) && choice >= 0 && choice <= max) return choice;
            Console.WriteLine("请输入菜单中的数字。");
        }
    }

    private static bool Prompt(Options options)
    {
        Console.WriteLine("Quartz 文章属性批处理（Enter 选择默认项）");
        PrintLicenseNotice();
        if (options.Directory == null)
        {
            string displayRoot = root.Length > Path.GetPathRoot(root).Length ? root.TrimEnd('\\', '/') : root;
            Console.WriteLine("文件夹（Enter 使用 BAT 所在目录）：" + displayRoot);
            Console.Write("输入其他目录（可留空）：");
            options.Directory = ReadLine().Trim('"');
        }
        ResolveTarget(options.Directory);
        options.Recursive = Choose(options.Recursive ? "子目录 [0 包含 / 1 不包含]：" : "子目录 [0 不包含 / 1 包含]：", 1) == 0
            ? options.Recursive : !options.Recursive;
        foreach (string field in Flags)
        {
            if (options.Changes.ContainsKey(field)) continue;
            int mode = Choose(field + " [0 保留 / 1 true / 2 false / 3 删除]：", 3);
            if (mode != 0) options.Changes[field] = mode == 3 ? Remove : (object)(mode == 1);
        }
        if (!options.Changes.ContainsKey("password"))
        {
            int mode = Choose("password [0 保留 / 1 设置 / 2 清除]：", 2);
            if (mode == 2) options.Changes["password"] = Remove;
            if (mode == 1)
            {
                while (true)
                {
                    string value = ReadHidden("密码（输入不可见）：");
                    if (value.Length != 0 && value == ReadHidden("再次输入密码：")) { options.Changes["password"] = value; break; }
                    Console.WriteLine("密码不能为空，两次输入必须一致。");
                }
            }
        }
        if (options.Changes.Count != 0) return true;
        Console.WriteLine("未选择要修改的属性。");
        return false;
    }

    private static string ReadHidden(string label)
    {
        if (Console.IsInputRedirected) throw new InputError("隐藏输入需要终端，请改用 --password-env。");
        Console.Write(label);
        var text = new StringBuilder();
        while (true)
        {
            ConsoleKeyInfo key = Console.ReadKey(true);
            if (key.Key == ConsoleKey.Enter) { Console.WriteLine(); return text.ToString(); }
            if (key.Key == ConsoleKey.Escape) throw new OperationCanceledException();
            if (key.Key == ConsoleKey.Backspace && text.Length > 0) text.Length--;
            else if (!Char.IsControl(key.KeyChar)) text.Append(key.KeyChar);
        }
    }

    private static void Run(Options options)
    {
        if (options.Changes.Count == 0) throw new InputError("没有选择需要修改的属性。");
        string target = ResolveTarget(options.Directory);
        var files = new List<string>();
        Collect(target, options.Recursive, files);
        files.Sort(StringComparer.OrdinalIgnoreCase);
        var updates = new List<Update>();
        foreach (string file in files)
        {
            string relative = Relative(target, file);
            try
            {
                CheckDirectory(Path.GetDirectoryName(file));
                using (var stream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.Read))
                {
                    CheckFile(stream, false);
                    byte[] original = ReadBytes(stream);
                    string before = Utf8.GetString(original);
                    string after = Frontmatter.Edit(before, options.Changes);
                    if (before != after) updates.Add(new Update { Path = file, Relative = relative, Original = original, Result = Utf8.GetBytes(after) });
                }
            }
            catch (DecoderFallbackException) { throw new InputError(relative + "：文件不是有效的 UTF-8。"); }
            catch (Frontmatter.InvalidYaml error) { throw new InputError(relative + "：" + error.Message); }
            catch (InputError error) { throw new InputError(relative + "：" + error.Message); }
            catch (IOException) { throw new InputError(relative + "：无法读取文件。"); }
            catch (UnauthorizedAccessException) { throw new InputError(relative + "：没有读取权限。"); }
        }
        Console.WriteLine("\n文件夹：" + target);
        foreach (var change in options.Changes)
            Console.WriteLine("  " + change.Key + ": " + (change.Value == Remove ? "删除属性" : change.Key == "password" ? "[已隐藏]" : (bool)change.Value ? "true" : "false"));
        foreach (var update in updates) Console.WriteLine("  将修改 " + update.Relative);
        Console.WriteLine("共扫描 " + files.Count + " 个 Markdown 文件，需要修改 " + updates.Count + " 个。");
        if (updates.Count == 0) { Console.WriteLine("没有需要写入的变更。"); return; }
        if (options.Interactive && !options.Write && !options.DryRun)
            options.Write = Choose("[0 仅预览 / 1 备份并写入]：", 1) == 1;
        if (!options.Write) { Console.WriteLine("预览完成，文件未修改。"); return; }
        WriteBatch(target, updates);
    }

    private static string ResolveTarget(string directory)
    {
        if (String.IsNullOrEmpty(directory)) directory = ".";
        if (directory.StartsWith(@"\\?\", StringComparison.Ordinal) || directory.StartsWith(@"\\.\", StringComparison.Ordinal) ||
            (Path.IsPathRooted(directory) && !directory.StartsWith(@"\\", StringComparison.Ordinal) &&
             !(directory.Length >= 3 && directory[1] == ':' && (directory[2] == '\\' || directory[2] == '/'))))
            throw new InputError("请使用相对 BAT 的路径，或完整的文件夹路径。");
        string target;
        try { target = Path.GetFullPath(Path.Combine(root, directory)); }
        catch (ArgumentException) { throw new InputError("文件夹路径无效。"); }
        if (!IsWithin(root, target)) throw new InputError("目标文件夹必须位于 BAT 所在目录或其子目录内。");
        CheckDirectory(target);
        return target;
    }

    private static bool IsWithin(string parent, string path)
    {
        string prefix = parent.TrimEnd('\\', '/') + "\\";
        return path.TrimEnd('\\', '/').Equals(parent.TrimEnd('\\', '/'), StringComparison.OrdinalIgnoreCase) ||
            path.StartsWith(prefix, StringComparison.OrdinalIgnoreCase);
    }

    private static string Relative(string parent, string path)
    {
        return path.TrimEnd('\\', '/').Equals(parent.TrimEnd('\\', '/'), StringComparison.OrdinalIgnoreCase)
            ? "" : path.Substring(parent.TrimEnd('\\', '/').Length + 1).TrimEnd('\\', '/');
    }

    private static bool Excluded(string name, bool top)
    {
        return name.StartsWith(".", StringComparison.Ordinal) || name.Equals("node_modules", StringComparison.OrdinalIgnoreCase) ||
            name.Equals("public", StringComparison.OrdinalIgnoreCase) || (top && name.Equals("scripts", StringComparison.OrdinalIgnoreCase));
    }

    private static void CheckDirectory(string directory, bool checkExcluded = true)
    {
        string cursor = root;
        CheckDirectoryEntry(cursor);
        foreach (string name in Relative(root, directory).Split(new[] { '\\', '/' }, StringSplitOptions.RemoveEmptyEntries))
        {
            if (checkExcluded && Excluded(name, cursor == root)) throw new InputError("不能选择隐藏、依赖、脚本、备份或 public 目录。");
            cursor = Path.Combine(cursor, name);
            CheckDirectoryEntry(cursor);
        }
    }

    private static void CheckDirectoryEntry(string directory)
    {
        if (!Directory.Exists(directory)) throw new InputError("指定路径不是可访问的文件夹。");
        if ((File.GetAttributes(directory) & FileAttributes.ReparsePoint) != 0) throw new InputError("不能使用链接或联接目录。");
    }

    private static void Collect(string directory, bool recursive, List<string> files)
    {
        CheckDirectory(directory);
        foreach (string entry in Directory.EnumerateFileSystemEntries(directory))
        {
            string name = Path.GetFileName(entry);
            if (name.StartsWith(".", StringComparison.Ordinal)) continue;
            FileAttributes attributes = File.GetAttributes(entry);
            if ((attributes & (FileAttributes.ReparsePoint | FileAttributes.Hidden)) != 0) continue;
            if ((attributes & FileAttributes.Directory) != 0)
            {
                if (recursive && !Excluded(name, Relative(root, directory) == "")) Collect(entry, true, files);
            }
            else if (Path.GetExtension(entry).Equals(".md", StringComparison.OrdinalIgnoreCase) && !ToolFiles.Contains(Relative(root, entry))) files.Add(entry);
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct FileInfoWin32
    {
        public FileAttributes Attributes;
        public System.Runtime.InteropServices.ComTypes.FILETIME Created, Accessed, Written;
        public uint Volume, SizeHigh, SizeLow, Links, IndexHigh, IndexLow;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetFileInformationByHandle(SafeFileHandle handle, out FileInfoWin32 info);

    private static void CheckFile(FileStream stream, bool writing)
    {
        if ((File.GetAttributes(stream.Name) & FileAttributes.ReparsePoint) != 0) throw new InputError("不处理链接文件。");
        FileInfoWin32 info;
        if (!GetFileInformationByHandle(stream.SafeFileHandle, out info)) throw new IOException("GetFileInformationByHandle failed.");
        if ((info.Attributes & (FileAttributes.Directory | FileAttributes.ReparsePoint)) != 0) throw new InputError("不处理链接文件或目录。");
        if (writing && info.Links > 1) throw new InputError("不写入有硬链接的文章。");
    }

    private static byte[] ReadBytes(FileStream stream)
    {
        stream.Position = 0;
        using (var buffer = new MemoryStream()) { stream.CopyTo(buffer); return buffer.ToArray(); }
    }

    private static void CheckUnchanged(FileStream stream, Update update)
    {
        CheckFile(stream, true);
        if (!ReadBytes(stream).SequenceEqual(update.Original)) throw new InputError("文件在预览后已变更，请重新运行。");
    }

    private static void WriteBatch(string target, List<Update> updates)
    {
        foreach (Update update in updates)
        {
            try
            {
                CheckDirectory(Path.GetDirectoryName(update.Path));
                using (var stream = new FileStream(update.Path, FileMode.Open, FileAccess.ReadWrite, FileShare.Read)) CheckUnchanged(stream, update);
            }
            catch (InputError error) { throw new InputError(update.Relative + "：" + error.Message); }
            catch (IOException) { throw new InputError(update.Relative + "：文件无法打开写入。"); }
            catch (UnauthorizedAccessException) { throw new InputError(update.Relative + "：没有写入权限。"); }
        }
        string parent = Path.Combine(root, ".frontmatter-backups");
        CheckDirectory(root);
        Directory.CreateDirectory(parent);
        CheckDirectory(parent, false);
        string backup = Path.Combine(parent, DateTime.UtcNow.ToString("yyyyMMdd-HHmmss-fff") + "-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(backup);
        foreach (Update update in updates)
        {
            string destination = Path.Combine(backup, "files", update.Relative);
            Directory.CreateDirectory(Path.GetDirectoryName(destination));
            CheckDirectory(Path.GetDirectoryName(destination), false);
            using (var file = new FileStream(destination, FileMode.CreateNew)) file.Write(update.Original, 0, update.Original.Length);
        }
        string manifest = new JavaScriptSerializer().Serialize(new {
            sourceDirectory = target, createdAt = DateTime.UtcNow.ToString("o"), files = updates.Select(update => update.Relative).ToArray()
        });
        File.WriteAllText(Path.Combine(backup, "manifest.json"), manifest + "\n", Utf8);
        int written = 0;
        foreach (Update update in updates)
        {
            try
            {
                CheckDirectory(Path.GetDirectoryName(update.Path));
                using (var stream = new FileStream(update.Path, FileMode.Open, FileAccess.ReadWrite, FileShare.Read))
                {
                    CheckUnchanged(stream, update);
                    stream.Position = 0;
                    stream.Write(update.Result, 0, update.Result.Length);
                    stream.SetLength(update.Result.Length);
                }
                written++;
            }
            catch (Exception error) { WriteFailed(backup, written, update, error); }
        }
        Console.WriteLine("已修改 " + written + " 个文件。\n原件备份：" + backup);
    }

    private static void WriteFailed(string backup, int written, Update update, Exception error)
    {
        throw new InputError("写入中断，已完成 " + written + " 个文件。原件备份：" + backup + "\n" +
            update.Relative + "：" + (error is InputError ? error.Message : "无法写入文件。"));
    }
}
