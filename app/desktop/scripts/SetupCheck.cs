using System;
using System.IO;
using System.Diagnostics;
using System.Windows.Forms;
using System.Drawing;
using System.Threading;
using Microsoft.Win32;

internal static class SetupCheck {
    const string Title = "浪浪创意工作台安装";
    const string Revision = "2026-12-18.1";
    static string exe;
    static bool Existing(string path) {
        try {
            if (String.IsNullOrWhiteSpace(path) || path.Length < 4 || path[1] != ':' || path[2] != '\\') return false;
            var dir = new DirectoryInfo(path);
            if (!dir.Exists || dir.Parent == null || !String.Equals(dir.FullName.TrimEnd('\\'),path.TrimEnd('\\'),StringComparison.OrdinalIgnoreCase)) return false;
            return File.Exists(Path.Combine(path,exe)) && File.Exists(Path.Combine(path,"resources","app.asar")) &&
                (File.Exists(Path.Combine(path,"resources","studio-install.txt")) || File.Exists(Path.Combine(path,"Uninstall "+exe)));
        } catch { return false; }
    }
    static string Read(RegistryKey key,string field) { return key == null ? "" : Convert.ToString(key.GetValue(field,"")); }
    static string Locate(RegistryHive hive,string key,string uninstall,out bool stale) {
        stale=false;
        foreach(var view in new[]{RegistryView.Registry64,RegistryView.Registry32}) {
            using(var root=RegistryKey.OpenBaseKey(hive,view))
            using(var app=root.OpenSubKey(key))
            using(var entry=root.OpenSubKey(uninstall)) {
                foreach(var value in new[]{Read(app,"InstallLocation"),Read(entry,"InstallLocation"),Read(entry,"DisplayIcon"),Read(entry,"UninstallString")}) {
                    if(String.IsNullOrWhiteSpace(value)) continue;
                    stale=true;
                    try {
                        string path=value.Trim();
                        if(path.StartsWith("\"")) path=path.Split('"')[1];
                        int end=path.LastIndexOf(".exe",StringComparison.OrdinalIgnoreCase);
                        if(end>=0 && !Directory.Exists(path)) path=Path.GetDirectoryName(path.Substring(0,end+4));
                        if(Existing(path)) return path.TrimEnd('\\');
                    } catch { }
                }
            }
        }
        return "";
    }
    static bool ExitOld(string path,bool silent) {
        if(!Existing(path)) return true;
        var target=Path.Combine(path,exe);
        for(;;) {
            bool running=false;
            foreach(var p in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(exe))) using(p) {
                try {
                    if(p.HasExited || !String.Equals(p.MainModule.FileName,target,StringComparison.OrdinalIgnoreCase)) continue;
                    running=true;
                    if(!silent && p.MainWindowHandle!=IntPtr.Zero) {
                        if(MessageBox.Show("检测到正在运行的工作台。请先保存项目和草稿。\n\n"+target+"\n\n点击确定将请求关闭旧版。若出现关闭选项，请选择退出程序。",Title,MessageBoxButtons.OKCancel,MessageBoxIcon.Information)!=DialogResult.OK) return false;
                        p.CloseMainWindow(); p.WaitForExit(5000);
                    }
                } catch (InvalidOperationException) { } catch (System.ComponentModel.Win32Exception) { }
            }
            if(running) {
                Thread.Sleep(350);
                running=false;
                foreach(var p in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(exe))) using(p) {
                    try { if(!p.HasExited && String.Equals(p.MainModule.FileName,target,StringComparison.OrdinalIgnoreCase)) running=true; }
                    catch(InvalidOperationException) { } catch(System.ComponentModel.Win32Exception) { }
                }
            }
            if(!running) {
                try { using(File.Open(target,FileMode.Open,FileAccess.Read,FileShare.None)) return true; } catch(IOException) { }
            }
            if(silent || MessageBox.Show("旧版仍在运行。请保存工作，从系统托盘右键选择「退出程序」，再点重试。",Title,MessageBoxButtons.RetryCancel,MessageBoxIcon.Warning)!=DialogResult.Retry) return false;
        }
    }
    static Form CreateTermsForm() {
            var form=new Form();
            form.Text=Title; form.StartPosition=FormStartPosition.CenterScreen;form.MinimizeBox=false;form.MaximizeBox=false;
            form.AutoScaleMode=AutoScaleMode.Dpi;form.Font=new Font("Microsoft YaHei UI",10);form.ClientSize=new Size(580,450);form.FormBorderStyle=FormBorderStyle.FixedDialog;
            var stack=new FlowLayoutPanel{Dock=DockStyle.Fill,FlowDirection=FlowDirection.TopDown,WrapContents=false,AutoScroll=true,Padding=new Padding(20,12,20,12)};
            form.Controls.Add(stack);
            var next=new Button{Text="同意并继续",Enabled=false,DialogResult=DialogResult.OK,Width=132,Height=36};
            var cancel=new Button{Text="取消安装",DialogResult=DialogResult.Cancel,Width=110,Height=36};
            stack.Controls.Add(new Label{Text="安装前，请阅读并逐项确认",AutoSize=true,Font=new Font(form.Font,FontStyle.Bold)});
            string[] labels={"我同意免责条款","我同意安全、绿色、健康使用条款","我同意仅限自用、禁止售卖条款"};
            string[] copy={"生成内容可能出现错误。请自行核实内容、素材授权与第三方服务费用，并对使用和发布行为负责。依法应由软件提供方承担的责任不受影响。","请合法使用素材与模型服务，保护隐私和知识产权。不得用于诈骗、侵害他人权益、传播违法有害内容或危害网络安全。","本软件仅供使用者自用。未经权利人许可，不得出售、转售、出租、收费分发软件或将软件打包搭售。生成作品的使用按素材授权和模型服务条款执行。"};
            var boxes=new CheckBox[3];
            for(int i=0;i<3;i++) {
                boxes[i]=new CheckBox{Text=labels[i],AutoSize=true,Margin=new Padding(3,16,0,4)};
                boxes[i].CheckedChanged+=delegate {next.Enabled=Array.TrueForAll(boxes,b=>b!=null && b.Checked);};
                stack.Controls.Add(boxes[i]);
                stack.Controls.Add(new Label{Text=copy[i],AutoSize=true,MaximumSize=new Size(508,0),ForeColor=Color.FromArgb(60,70,85)});
            }
            var actions=new FlowLayoutPanel{Width=512,Height=50,FlowDirection=FlowDirection.RightToLeft,Margin=new Padding(0,16,0,0)};
            actions.Controls.Add(next);actions.Controls.Add(cancel);stack.Controls.Add(actions);form.CancelButton=cancel;form.AcceptButton=next;
            return form;
    }
    static bool Consent() {
        using(var form=CreateTermsForm()) {
            return form.ShowDialog()==DialogResult.OK && ((Button)form.AcceptButton).Enabled;
        }
    }
    [STAThread] static int Main(string[] args) {
        Application.EnableVisualStyles();
        try {
            exe=args[0];
            if(args[1]=="check") return ExitOld(args[2],args[3]=="silent")?0:2;
            string key=args[1],uninstall=args[2];bool userMissing,machineMissing;
            string user=Locate(RegistryHive.CurrentUser,key,uninstall,out userMissing),machine=Locate(RegistryHive.LocalMachine,key,uninstall,out machineMissing);
            bool silent=args[3]=="silent",inner=args[4]=="inner";
            if(!inner && !ExitOld(user,silent)) return 2;
            if(!ExitOld(machine,silent))return 2;
            if(!inner && user=="" && machine=="" && (userMissing || machineMissing)) {
                if(silent || MessageBox.Show("未找到登记的旧安装目录。请检查原磁盘是否在线。继续后请手动选择安装位置。",Title,MessageBoxButtons.OKCancel,MessageBoxIcon.Warning)!=DialogResult.OK)return 2;
            }
            using(var settings=Registry.CurrentUser.CreateSubKey(key+"-SetupConsent")) {
                if(!inner && (!silent || (user=="" && machine=="") || Read(settings,"Version")!=Revision)) {
                    if(!Environment.UserInteractive || !Consent())return 2;
                    settings.SetValue("Version",Revision);
                }
            }
            File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"location.ini"),"[Install]\r\nUser="+user+"\r\nMachine="+machine+"\r\n",System.Text.Encoding.Unicode);
            return 0;
        } catch(Exception e){MessageBox.Show("安装前检查失败，请确认文件权限后重试。\n"+e.Message,Title);return 3;}
    }
}
