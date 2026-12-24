using System.Drawing;
using System.Management;using System.Runtime.InteropServices;using System.Reflection;
using System;using System.IO;using System.IO.Compression;using System.Diagnostics;using System.Windows.Forms;using System.Net;using System.Text;using System.Web.Script.Serialization;using System.Collections.Generic;using System.Threading;using System.Security.Cryptography;using System.Text.RegularExpressions;
class QuizApp:Form{
 static string BaseDir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"LocalPartyQuiz");
 static string Runtime=Path.Combine(BaseDir,"runtime","BUILD_TAG");
 const string BuildVersion="RELEASE_VERSION_TAG", RepoUrl="https://github.com/kirik2606/local-party-quiz-public", ReleaseApi="https://api.github.com/repos/kirik2606/local-party-quiz-public/releases/latest", ArchiveName="local-party-quiz-windows-x64.zip";
 Label updateStatus=new Label();Button checkUpdateButton,downloadUpdateButton;string availableTag=null,preparedTag=null,preparedDir=null,preparedHash=null;bool checkingUpdate=false,downloadingUpdate=false,updateHandoff=false,updateIdle=false;
 ComboBox modeSelect=new ComboBox();Label modeHelp=new Label();bool updatingMode=false;
 Process child;bool editorMode=false;Dictionary<string,Button> controlsByName=new Dictionary<string,Button>();string token=Guid.NewGuid().ToString("N"),baseUrl;int port;Label status=new Label();Label addresses=new Label();Label gameStatus=new Label();Label progressLabel=new Label();ProgressBar progress=new ProgressBar();ListView scores=new ListView();System.Windows.Forms.Timer timer=new System.Windows.Forms.Timer();
 readonly Color Ink=Color.FromArgb(22,39,35), Accent=Color.FromArgb(244,203,120), Card=Color.FromArgb(28,57,51), Paper=Color.FromArgb(252,244,227), Muted=Color.FromArgb(189,210,202);
 readonly Panel surface=new Panel(),heading=new Panel(),primary=new Panel(),body=new Panel(),dashboard=new Panel();
 readonly Panel gameCard=new Panel(),appearanceCard=new Panel(),networkCard=new Panel(),scoreCard=new Panel(),toolsCard=new Panel();
 readonly Label headingTitle=new Label(),gameTitle=new Label(),appearanceTitle=new Label(),networkTitle=new Label(),scoreTitle=new Label(),toolsTitle=new Label(),appearanceHint=new Label(),tvPolicy=new Label();
 readonly ComboBox themeSelect=new ComboBox();
 readonly CheckBox snowChoice=new CheckBox();
 readonly ToolTip fullText=new ToolTip();
 static readonly string[] ThemeIds={"default","winter","theatre","aurora"};
 static readonly string[] PrimaryActions={"Запустить игру","Остановить игру","Открыть телевизор","Редактор игры","Начать автоигру"};
 static readonly string[] NetworkActions={"Пульт ведущего","Игроки","Заменить ведущего","Сбросить сессию"};
 static readonly string[] ToolsActions={"Проверить обновления","Скачать обновление","Все релизы","Проверить ПК","Компоненты Windows"};
 bool updatingAppearance,arranging;
 float layoutScale=1f;
 int layoutColumns;
 public QuizApp(int p,bool layoutTest=false){
  port=p;baseUrl="http://127.0.0.1:"+port;Text="Локальный квиз — управление";
  AutoScaleMode=AutoScaleMode.None;StartPosition=FormStartPosition.CenterScreen;
  BackColor=Ink;ForeColor=Paper;Font=new Font("Segoe UI",10);
  using(var graphics=CreateGraphics())layoutScale=Math.Max(1f,graphics.DpiX/96f);
  var area=Screen.PrimaryScreen.WorkingArea;MinimumSize=new Size(D(420),D(320));
  Size=new Size(Math.Min(D(1000),area.Width-D(12)),Math.Min(D(650),area.Height-D(12)));
  SuspendLayout();
  heading.TabIndex=0;primary.TabIndex=1;body.TabIndex=2;
  heading.BackColor=Ink;primary.BackColor=Ink;body.AutoScroll=true;body.TabStop=false;dashboard.TabStop=false;
  surface.Dock=DockStyle.Fill;Controls.Add(surface);surface.Controls.Add(heading);surface.Controls.Add(primary);surface.Controls.Add(body);body.Controls.Add(dashboard);
  TitleLabel(heading,headingTitle,"Local Party Quiz");headingTitle.Font=new Font(Font.FontFamily,18,FontStyle.Bold);
  AddLabel(heading,status,Muted);status.Text="Сервер остановлен";
  Add(primary,"Запустить игру",delegate{StartServer();}).Text="Запустить сервер";
  Add(primary,"Остановить игру",delegate{StopServer();}).Text="Остановить";
  Add(primary,"Открыть телевизор",delegate{Open("/tv");}).Text="Экран ТВ";
  Add(primary,"Редактор игры",delegate{Open("/editor");}).Text="Редактор";
  Add(primary,"Начать автоигру",delegate{AutoStart();});
  foreach(Panel card in new[]{gameCard,appearanceCard,networkCard,scoreCard,toolsCard}){
   card.BackColor=Card;card.TabIndex=dashboard.Controls.Count;dashboard.Controls.Add(card);
  }
  TitleLabel(gameCard,gameTitle,"Игра");
  modeSelect.DropDownStyle=ComboBoxStyle.DropDownList;modeSelect.AccessibleName="Режим игры";
  modeSelect.Items.AddRange(new object[]{"С ведущим","Без ведущего"});modeSelect.SelectedIndex=0;gameCard.Controls.Add(modeSelect);
  modeSelect.SelectedIndexChanged+=delegate{if(!updatingMode)try{SelectMode(modeSelect.SelectedIndex==1?"automatic":"hosted");}catch(Exception e){MessageBox.Show(this,e.Message,"Режим игры");RefreshStatus();}};
  AddLabel(gameCard,modeHelp,Muted);AddLabel(gameCard,gameStatus,Paper);AddLabel(gameCard,progressLabel,Muted);gameCard.Controls.Add(progress);
  TitleLabel(appearanceCard,appearanceTitle,"Оформление ТВ");
  themeSelect.DropDownStyle=ComboBoxStyle.DropDownList;themeSelect.AccessibleName="Тематический фон ТВ";
  themeSelect.Items.AddRange(new object[]{"Как в наборе","Зимняя ночь","Красный бархат","Северное сияние"});
  themeSelect.SelectedIndex=0;appearanceCard.Controls.Add(themeSelect);
  snowChoice.Text="Снежинки на ТВ";snowChoice.AutoEllipsis=true;appearanceCard.Controls.Add(snowChoice);
  themeSelect.SelectedIndexChanged+=delegate{SaveAppearance();};snowChoice.CheckedChanged+=delegate{SaveAppearance();};
  AddLabel(appearanceCard,appearanceHint,Muted);appearanceHint.Text="Меняется на экране ТВ сразу, без перезагрузки.";
  TitleLabel(networkCard,networkTitle,"Подключение");
  AddLabel(networkCard,addresses,Paper);AddLabel(networkCard,tvPolicy,Muted);
  Add(networkCard,"Пульт ведущего",delegate{Open("/host");});
  Add(networkCard,"Игроки",delegate{Open("/play");});
  Add(networkCard,"Заменить ведущего",delegate{Admin("replace");}).Text="Сменить ведущего";
  Add(networkCard,"Сбросить сессию",delegate{if(MessageBox.Show(this,"Очки, участники и ход раундов будут сброшены. Вопросы, оформление и медиа сохранятся. Начать новую сессию?","Новая сессия",MessageBoxButtons.YesNo)==DialogResult.Yes)Admin("reset");});
  TitleLabel(scoreCard,scoreTitle,"Участники");
  scores.View=View.Details;scores.FullRowSelect=true;scores.HideSelection=false;scores.GridLines=false;
  scores.AccessibleName="Очки и состояние участников";scores.BackColor=Ink;scores.ForeColor=Paper;
  scores.Columns.Add("Участник");scores.Columns.Add("Очки");scores.Columns.Add("Связь");scoreCard.Controls.Add(scores);
  TitleLabel(toolsCard,toolsTitle,"Обновления и диагностика");
  AddLabel(toolsCard,updateStatus,Muted);updateStatus.Text="Версия: "+BuildVersion;
  checkUpdateButton=Add(toolsCard,"Проверить обновления",delegate{CheckUpdates();});
  downloadUpdateButton=Add(toolsCard,"Скачать обновление",delegate{DownloadUpdate();});downloadUpdateButton.Enabled=false;
  Add(toolsCard,"Все релизы",delegate{OpenReleaseUrl(RepoUrl+"/releases");});
  Add(toolsCard,"Проверить ПК",delegate{MessageBox.Show(this,CheckPc(),"Проверка компьютера");});
  Add(toolsCard,"Компоненты Windows",delegate{Downloads();});
  ClearStats();UpdateButtons(false,false);ResumeLayout(true);ArrangeDashboard();
  surface.Resize+=delegate{ArrangeDashboard();};
  timer.Interval=2000;timer.Tick+=delegate{RefreshStatus();};
  if(!layoutTest)Shown+=delegate{try{RefreshStatus();timer.Start();CheckUpdates();}catch(Exception e){status.Text=e.Message;Log(e.ToString());}};
  FormClosing+=delegate(object sender,FormClosingEventArgs closing){
   if(downloadingUpdate&&!updateHandoff){closing.Cancel=true;MessageBox.Show(this,"Дождитесь окончания скачивания обновления.","Обновление");return;}
   if(!updateHandoff)DiscardPrepared();timer.Stop();try{if(child!=null&&!child.HasExited)StopServer();}catch(Exception e){Log(e.ToString());}timer.Stop();
  };
 }
 int D(int n){return (int)Math.Round(n*layoutScale);}
 void AddLabel(Control p,Label label,Color color){label.ForeColor=color;label.AutoEllipsis=true;p.Controls.Add(label);}
 void TitleLabel(Control p,Label label,string caption){AddLabel(p,label,Accent);label.Text=caption;label.Font=new Font(Font,FontStyle.Bold);}
 Button Add(Control p,string title,Action action){
  var b=new Button{Text=title,AccessibleName=title,AutoEllipsis=true,BackColor=Object.ReferenceEquals(p,primary)?Accent:Ink,ForeColor=Object.ReferenceEquals(p,primary)?Ink:Paper,FlatStyle=FlatStyle.Flat,TabIndex=p.Controls.Count,UseVisualStyleBackColor=false};
  b.FlatAppearance.BorderColor=Color.FromArgb(102,131,117);
  b.Click+=delegate{try{action();}catch(Exception e){MessageBox.Show(this,e.Message,"Квиз");}};p.Controls.Add(b);controlsByName[title]=b;return b;
 }
 int ArrangeButtons(Control panel,string[] keys,int x,int y,int width,int preferred,int maxColumns){
  int columns=Math.Max(1,Math.Min(maxColumns,(width+D(6))/(D(preferred)+D(6))));
  int step=(width+D(6))/columns;
  for(int i=0;i<keys.Length;i++){
   int column=i%columns,bx=x+column*step;
   controlsByName[keys[i]].SetBounds(bx,y+(i/columns)*D(39),Math.Max(1,column==columns-1?x+width-bx:step-D(6)),D(34));
  }
  return y+((keys.Length+columns-1)/columns)*D(39);
 }
 void Place(Control c,int x,int y,int w,int h){c.SetBounds(x,y,Math.Max(w,1),Math.Max(h,1));}
 int CardLayout(Panel card,int x,int y,int w){
  int pad=D(12),cw=w-2*pad,h;
  if(card==gameCard){
   Place(gameTitle,pad,D(10),cw,D(22));Place(modeSelect,pad,D(34),cw,D(30));Place(modeHelp,pad,D(66),cw,D(37));
   Place(gameStatus,pad,D(106),cw,D(102));Place(progressLabel,pad,D(209),cw,D(22));Place(progress,pad,D(233),cw,D(11));h=D(256);
  }else if(card==appearanceCard){
   Place(appearanceTitle,pad,D(10),cw,D(22));Place(themeSelect,pad,D(35),cw,D(30));Place(snowChoice,pad,D(66),cw,D(29));
   Place(appearanceHint,pad,D(97),cw,D(34));h=D(137);
  }else if(card==networkCard){
   Place(networkTitle,pad,D(10),cw,D(22));Place(addresses,pad,D(34),cw,D(56));Place(tvPolicy,pad,D(91),cw,D(43));
   h=ArrangeButtons(card,NetworkActions,pad,D(138),cw,137,2)+D(7);
  }else if(card==scoreCard){
   Place(scoreTitle,pad,D(10),cw,D(22));Place(scores,pad,D(34),cw,D(128));
   scores.Columns[0].Width=Math.Max(D(72),cw-D(170));scores.Columns[1].Width=D(55);scores.Columns[2].Width=D(96);h=D(173);
  }else{
   Place(toolsTitle,pad,D(10),cw,D(22));Place(updateStatus,pad,D(35),cw,D(32));
   h=ArrangeButtons(card,ToolsActions,pad,D(69),cw,145,3)+D(7);
  }
  Place(card,x,y,w,h);return y+h+D(9);
 }
 void ArrangeDashboard(){
  if(arranging||surface.ClientSize.Width<=D(60))return;arranging=true;
  try{
   int w=surface.ClientSize.Width,margin=D(12);
   Place(heading,0,0,w,D(59));Place(headingTitle,margin,D(4),w-2*margin,D(31));Place(status,margin,D(36),w-2*margin,D(21));
   int top=heading.Bottom,primaryBottom=ArrangeButtons(primary,PrimaryActions,margin,D(2),w-2*margin,112,5);
   Place(primary,0,top,w,primaryBottom+D(3));top=primary.Bottom;
   Place(body,0,top,w,surface.ClientSize.Height-top);
   int wide=w-2*margin-D(18),gap=D(10),left=margin,right=margin;
   layoutColumns=wide>=D(700)?2:1;
   int col=layoutColumns==2?(wide-gap)/2:wide,xx=layoutColumns==2?margin+col+gap:margin;
   left=CardLayout(gameCard,margin,left,col);
   if(layoutColumns==1){
    right=CardLayout(appearanceCard,margin,left,col);
    right=CardLayout(networkCard,margin,right,col);
    right=CardLayout(scoreCard,margin,right,col);
    right=CardLayout(toolsCard,margin,right,col);
   }else{
    int second=wide-col-gap;
    left=CardLayout(scoreCard,margin,left,col);
    right=CardLayout(appearanceCard,xx,right,second);
    right=CardLayout(networkCard,xx,right,second);
    right=CardLayout(toolsCard,xx,right,second);
   }
   var scroll=body.AutoScrollPosition;
   var needed=new Size(0,Math.Max(left,right));
   if(body.AutoScrollMinSize!=needed)body.AutoScrollMinSize=needed;
   scroll=body.AutoScrollPosition;Place(dashboard,scroll.X,scroll.Y,w-D(17),needed.Height);
  }finally{arranging=false;}
 }
 void ShowAppearance(Dictionary<string,object> d){
  var display=d["display"] as Dictionary<string,object>;
  var prefs=display==null?null:display["appearance"] as Dictionary<string,object>;
  updatingAppearance=true;
  try{
   int index=prefs==null?0:Array.IndexOf(ThemeIds,Convert.ToString(prefs["theme"]));
   int selected=Math.Max(index,0);if(themeSelect.SelectedIndex!=selected)themeSelect.SelectedIndex=selected;
   snowChoice.Checked=Flag(prefs,"snow");
   themeSelect.Enabled=true;snowChoice.Enabled=true;appearanceHint.Text="На ТВ применяется сразу, без перезагрузки.";
  }finally{updatingAppearance=false;}
 }
 void SaveAppearance(){
  if(updatingAppearance||!themeSelect.Enabled||themeSelect.SelectedIndex<0)return;
  try{Call("/api/launcher/appearance",new JavaScriptSerializer().Serialize(new{theme=ThemeIds[themeSelect.SelectedIndex],snow=snowChoice.Checked}));}
  catch(Exception e){MessageBox.Show(this,e.Message,"Оформление ТВ");}
  RefreshStatus();
 }
 static int TestLayout(string output){
  Directory.CreateDirectory(output);var lines=new List<string>();
  using(var app=new QuizApp(8794,true)){
   app.StartPosition=FormStartPosition.Manual;app.Location=new Point(0,0);app.Show();Application.DoEvents();
   foreach(var spec in new[]{"1366x768-100","1280x720-125","1280x720-150","narrow-150"}){
    bool narrow=spec.StartsWith("narrow");int scale=Int32.Parse(spec.Substring(spec.LastIndexOf('-')+1));
    int width=narrow?720:spec.StartsWith("1366")?1366:1280, height=narrow?580:spec.StartsWith("1366")?768:720;
    app.layoutScale=scale/100f;app.Font=new Font("Segoe UI",10*app.layoutScale);
    app.headingTitle.Font=new Font("Segoe UI",18*app.layoutScale,FontStyle.Bold);
    // Hosted runners cap top-level HWND size to their desktop (often 1024 px).
    // Size and capture the actual native client container at each test viewport instead.
    app.surface.Dock=DockStyle.None;app.surface.Size=new Size(width,height);
    if(app.surface.ClientSize!=new Size(width,height))throw new IOException("Wrong native viewport size: "+spec);
    app.UpdateButtons(true,false);
    app.controlsByName["Начать автоигру"].Enabled=true;app.modeSelect.Enabled=true;
    app.themeSelect.Enabled=true;app.snowChoice.Enabled=true;
    app.updatingAppearance=true;app.themeSelect.SelectedIndex=1;app.snowChoice.Checked=true;app.updatingAppearance=false;
    app.updatingMode=true;app.modeSelect.SelectedIndex=1;app.updatingMode=false;
    app.appearanceHint.Text="На ТВ применяется сразу, без перезагрузки.";
    app.status.Text="Сервер работает  ·  Порт 8787";
    app.gameStatus.Text="Демонстрационная игра · Приём ответов\nБез ведущего  ·  3 участника на связи\nРаунд 1 / 3  ·  Ответили 2 / 3\nВопрос: Какая бывает зима?";
    app.modeHelp.Text="Автоигра: ответьте или пропустите; при тишине игра ждёт.";
    app.addresses.Text="Игроки: http://192.0.2.10:8787/play\nЭкран ТВ: http://192.0.2.10:8787/tv";
    app.tvPolicy.Text="ТВ подключён · Звук готов";
    app.progressLabel.Text="Разыграно 4 / 15 вопросов";app.progress.Value=28;
    app.scores.Items.Clear();var row=new ListViewItem("Команда А");row.SubItems.Add("300");row.SubItems.Add("На связи");app.scores.Items.Add(row);
    app.ArrangeDashboard();app.body.AutoScrollPosition=Point.Empty;Application.DoEvents();
    if(app.layoutColumns!=(narrow?1:2))throw new IOException("Wrong column count: "+spec);
    foreach(var key in PrimaryActions)if(!app.primary.ClientRectangle.Contains(app.controlsByName[key].Bounds))throw new IOException("Clipped fixed command: "+key);
    if(app.body.Top<app.primary.Bottom||app.body.Height<app.D(150))throw new IOException("No usable content viewport: "+spec);
    if(!narrow&&app.appearanceCard.Bottom>app.body.ClientSize.Height)throw new IOException("Landscape appearance controls are below fold: "+spec);
    if(!app.SelectNextControl(null,true,true,true,true)||app.ActiveControl==null)throw new IOException("No keyboard focus: "+spec);
    using(var bitmap=new Bitmap(width,height)){app.surface.DrawToBitmap(bitmap,new Rectangle(0,0,width,height));bitmap.Save(Path.Combine(output,spec+".png"),System.Drawing.Imaging.ImageFormat.Png);}
    int primaryTop=app.primary.Top;app.body.ScrollControlIntoView(app.toolsCard);Application.DoEvents();
    if(app.primary.Top!=primaryTop)throw new IOException("Fixed controls scrolled: "+spec);
    int columns=app.layoutColumns;
    lines.Add("PASS: fixed commands, focus, scroll separation; "+spec+"; "+columns.ToString()+" column"+(narrow?"":"s")+", content "+app.body.ClientSize.Width+"x"+app.body.ClientSize.Height);
   }
   app.Close();
  }
  File.WriteAllLines(Path.Combine(output,"layout-report.txt"),lines);
  return 0;
 }
 static void Extract(){
 var marker=Path.Combine(Runtime,".complete");if(File.Exists(marker)&&File.Exists(Path.Combine(Runtime,"node.exe"))&&File.Exists(Path.Combine(Runtime,"server.mjs")))return;
 Directory.CreateDirectory(Runtime);using(var stream=typeof(QuizApp).Assembly.GetManifestResourceStream("payload.zip"))using(var archive=new ZipArchive(stream,ZipArchiveMode.Read)){
 foreach(var entry in archive.Entries){var target=Path.GetFullPath(Path.Combine(Runtime,entry.FullName));if(!target.StartsWith(Path.GetFullPath(Runtime)+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))throw new IOException("Invalid archive path");if(entry.FullName.EndsWith("/")){Directory.CreateDirectory(target);continue;}Directory.CreateDirectory(Path.GetDirectoryName(target));entry.ExtractToFile(target,true);}}
 File.WriteAllText(marker,"ready");
 }
 string OwnerFile {get{return Path.Combine(BaseDir,"data","local-party-quiz",port.ToString(),"owner.json");}}
 [DllImport("iphlpapi.dll")]static extern uint GetExtendedTcpTable(IntPtr table,ref int size,bool sort,int family,int type,uint reserved);
 int Listener(){int size=0;GetExtendedTcpTable(IntPtr.Zero,ref size,false,2,3,0);var buf=Marshal.AllocHGlobal(size);try{if(GetExtendedTcpTable(buf,ref size,false,2,3,0)!=0)throw new IOException("Cannot read listening ports");int count=Marshal.ReadInt32(buf);for(int i=0;i<count;i++){var row=IntPtr.Add(buf,4+24*i);int raw=Marshal.ReadInt32(row,8);int local=(ushort)IPAddress.NetworkToHostOrder((short)raw);if(local==port)return Marshal.ReadInt32(row,20);}return 0;}finally{Marshal.FreeHGlobal(buf);}}
 string TrustedScript(int pid){try{using(var search=new ManagementObjectSearcher("SELECT CommandLine FROM Win32_Process WHERE ProcessId="+pid)){foreach(ManagementObject obj in search.Get()){var cmd=Convert.ToString(obj["CommandLine"]);var legacy=Path.Combine(Directory.GetParent(Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location)).FullName,"server.mjs");if(cmd.IndexOf(legacy,StringComparison.OrdinalIgnoreCase)>=0)return legacy;var cache=Path.Combine(BaseDir,"runtime")+Path.DirectorySeparatorChar;int start=cmd.IndexOf(cache,StringComparison.OrdinalIgnoreCase);if(start>=0){int end=cmd.IndexOf("server.mjs",start,StringComparison.OrdinalIgnoreCase);if(end>start)return cmd.Substring(start,end-start+10);}}}}catch{}return null;}
 void Log(string text){Directory.CreateDirectory(BaseDir);File.AppendAllText(Path.Combine(BaseDir,"launcher.log"),DateTime.Now.ToString("s")+" "+text+Environment.NewLine);}
 class TimedWebClient:WebClient{protected override WebRequest GetWebRequest(Uri address){var r=base.GetWebRequest(address);r.Timeout=1200;return r;}}
 string Call(string route,string data=null){using(var w=new TimedWebClient()){w.Encoding=Encoding.UTF8;w.Headers["x-launcher-token"]=token;if(data==null)return w.DownloadString(baseUrl+route);w.Headers[HttpRequestHeader.ContentType]="application/json";return w.UploadString(baseUrl+route,"POST",data);}}

 static bool ParseBuild(string tag,out int run,out int attempt){
  run=0;attempt=0;if(String.IsNullOrEmpty(tag))return false;
  var parts=tag.Split('-');return parts.Length==3&&parts[0]=="build"&&Int32.TryParse(parts[1],out run)&&Int32.TryParse(parts[2],out attempt)&&run>0&&attempt>0&&tag=="build-"+run+"-"+attempt;
 }
 static bool NewerBuild(string current,string latest){
  int cr,ca,lr,la;if(!ParseBuild(latest,out lr,out la))return false;
  if(!ParseBuild(current,out cr,out ca))return true;
  return lr>cr||(lr==cr&&la>ca);
 }
 static string PublishedTag(string json){
  var d=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(json);
  if(d==null||Flag(d,"draft")||Flag(d,"prerelease")||!d.ContainsKey("tag_name")||!d.ContainsKey("assets"))return null;
  string tag=Convert.ToString(d["tag_name"]);int run,attempt;if(!ParseBuild(tag,out run,out attempt))return null;
  var assets=d["assets"] as System.Collections.IList;if(assets==null)return null;bool archive=false,checksum=false;
  foreach(var item in assets){
   var asset=item as Dictionary<string,object>;if(asset==null||!asset.ContainsKey("name")||!asset.ContainsKey("state")||Convert.ToString(asset["state"])!="uploaded"||!asset.ContainsKey("size")||Convert.ToInt64(asset["size"])<=0)continue;
   string name=Convert.ToString(asset["name"]);
   if(name==ArchiveName)archive=true;if(name==ArchiveName+".sha256")checksum=true;
  }
  return archive&&checksum?tag:null;
 }
 static string ReadLatestRelease(){
  ServicePointManager.SecurityProtocol|=SecurityProtocolType.Tls12;
  var req=(HttpWebRequest)WebRequest.Create(ReleaseApi);req.UserAgent="LocalPartyQuiz/"+BuildVersion;req.Accept="application/vnd.github+json";req.Timeout=6000;req.ReadWriteTimeout=6000;req.AllowAutoRedirect=false;
  using(var response=(HttpWebResponse)req.GetResponse())using(var stream=response.GetResponseStream())using(var reader=new StreamReader(stream,Encoding.UTF8)){
   var buffer=new char[4096];var json=new StringBuilder();int count;while((count=reader.Read(buffer,0,buffer.Length))>0){if(json.Length+count>1024*1024)throw new IOException("Слишком большой ответ GitHub");json.Append(buffer,0,count);}
   return PublishedTag(json.ToString());
  }
 }
 void CheckUpdates(){
  if(checkingUpdate||downloadingUpdate)return;checkingUpdate=true;availableTag=null;checkUpdateButton.Enabled=false;downloadUpdateButton.Enabled=false;updateStatus.Text="Версия: "+BuildVersion+" · проверка обновлений…";
  ThreadPool.QueueUserWorkItem(delegate{
   string latest=null,error=null;
   try{latest=ReadLatestRelease();if(latest==null)error="Нет подходящего опубликованного релиза";}
   catch(WebException ex){var response=ex.Response as HttpWebResponse;error=response!=null&&response.StatusCode==HttpStatusCode.NotFound?"Репозиторий пока недоступен или закрыт":"GitHub недоступен. Повторите проверку позже";if(response!=null)response.Dispose();}
   catch(Exception){error="Не удалось проверить обновления";}
   try{if(IsDisposed||Disposing)return;BeginInvoke((Action)delegate{
    if(IsDisposed||Disposing)return;checkingUpdate=false;checkUpdateButton.Enabled=true;
    if(error!=null){updateStatus.Text="Версия: "+BuildVersion+" · "+error;return;}
    if(NewerBuild(BuildVersion,latest)){if(preparedTag!=null&&preparedTag!=latest)DiscardPrepared();availableTag=latest;updateStatus.Text="Версия: "+BuildVersion+" · доступен "+latest;RefreshUpdateButton();}
    else{DiscardPrepared();updateStatus.Text="Версия: "+BuildVersion+" · актуальная версия";RefreshUpdateButton();}
   });}catch(InvalidOperationException){}
  });
 }
 static void OpenReleaseUrl(string url){Process.Start(new ProcessStartInfo(url){UseShellExecute=true});}

 static string FileSha256(string path){using(var sha=SHA256.Create())using(var stream=File.OpenRead(path))return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","").ToLowerInvariant();}
 static string ParseChecksum(string text,string filename){
  var m=Regex.Match(text.Trim(),@"^([a-fA-F0-9]{64})[ \t]+\*?"+Regex.Escape(filename)+@"$");
  if(!m.Success)throw new IOException("Некорректная контрольная сумма");return m.Groups[1].Value.ToLowerInvariant();
 }
 static bool TrustedDownloadUri(Uri uri){
  return uri!=null&&uri.Scheme=="https"&&uri.IsDefaultPort&&String.IsNullOrEmpty(uri.UserInfo)&&(uri.Host=="github.com"||uri.Host=="release-assets.githubusercontent.com"||uri.Host=="objects.githubusercontent.com"||uri.Host=="github-releases.githubusercontent.com");
 }
 static HttpWebResponse OpenAsset(string url){
  ServicePointManager.SecurityProtocol|=SecurityProtocolType.Tls12;Uri uri=new Uri(url);
  for(int n=0;n<6;n++){
   if(!TrustedDownloadUri(uri))throw new IOException("Недоверенный адрес скачивания");
   var req=(HttpWebRequest)WebRequest.Create(uri);req.UserAgent="LocalPartyQuiz/"+BuildVersion;req.Timeout=15000;req.ReadWriteTimeout=20000;req.AllowAutoRedirect=false;
   var response=(HttpWebResponse)req.GetResponse();
   int status=(int)response.StatusCode;if(status==200)return response;
   string next=response.Headers["Location"];response.Dispose();
   if(status<300||status>=400||String.IsNullOrEmpty(next))throw new IOException("GitHub вернул неожиданный ответ");
   uri=new Uri(uri,next);
  }
  throw new IOException("Слишком много перенаправлений");
 }
 static void DownloadAsset(string url,string path,long limit,Action<long,long> progress){
  using(var response=OpenAsset(url))using(var stream=response.GetResponseStream())using(var output=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
   long total=response.ContentLength,done=0;if(total>limit||total==0)throw new IOException("Недопустимый размер файла обновления");
   var buffer=new byte[128*1024];int count;long last=0;
   while((count=stream.Read(buffer,0,buffer.Length))>0){done+=count;if(done>limit)throw new IOException("Файл обновления слишком большой");output.Write(buffer,0,count);if(progress!=null&&done-last>=1024*1024){last=done;progress(done,total);}}
   if(done==0||(total>=0&&done!=total))throw new IOException("Загрузка прервана");if(progress!=null)progress(done,total);
  }
 }
 static ZipArchiveEntry ExactEntry(ZipArchive zip,string name,long limit){
  ZipArchiveEntry found=null;foreach(var entry in zip.Entries)if(String.Equals(entry.FullName,name,StringComparison.Ordinal)){if(found!=null)throw new IOException("Повтор файла в архиве");found=entry;}
  if(found==null||found.Length<=0||found.Length>limit)throw new IOException("Нет файла или неверный размер: "+name);return found;
 }
 static string ExtractVerifiedUpdate(string archive,string destination,string tag){
  const long maxExe=512L*1024*1024;
  using(var zip=ZipFile.OpenRead(archive)){
   var meta=ExactEntry(zip,"build-info.json",65536);Dictionary<string,object> d;
   using(var reader=new StreamReader(meta.Open(),Encoding.UTF8))d=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(reader.ReadToEnd());
   if(d==null||!d.ContainsKey("releaseVersion")||Convert.ToString(d["releaseVersion"])!=tag||!d.ContainsKey("exeBytes")||!d.ContainsKey("exeSha256"))throw new IOException("Версия архива не совпадает с релизом");
   var exe=ExactEntry(zip,"Local Party Quiz.exe",maxExe);string expected=Convert.ToString(d["exeSha256"]).ToLowerInvariant();
   if(!Regex.IsMatch(expected,@"^[a-f0-9]{64}$")||Convert.ToInt64(d["exeBytes"])!=exe.Length)throw new IOException("Некорректные данные EXE");
   var sums=ExactEntry(zip,"SHA256SUMS.txt",4096);using(var reader=new StreamReader(sums.Open(),Encoding.UTF8))if(ParseChecksum(reader.ReadToEnd(),"Local Party Quiz.exe")!=expected)throw new IOException("Контрольные суммы EXE не совпадают");
   long done=0;using(var input=exe.Open())using(var output=new FileStream(destination,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
    var buf=new byte[128*1024];int n;while((n=input.Read(buf,0,buf.Length))>0){done+=n;if(done>exe.Length)throw new IOException("Неверный размер EXE");output.Write(buf,0,n);}if(done!=exe.Length)throw new IOException("EXE повреждён");
   }
   if(FileSha256(destination)!=expected)throw new IOException("Контрольная сумма EXE не совпадает");
   using(var file=File.OpenRead(destination)){if(file.ReadByte()!=77||file.ReadByte()!=90)throw new IOException("Файл не является Windows EXE");}
   return expected;
  }
 }
 void DiscardPrepared(){
  string dir=preparedDir;preparedDir=null;preparedTag=null;preparedHash=null;
  if(dir!=null)try{Directory.Delete(dir,true);}catch(Exception ex){Log("Update cleanup: "+ex.Message);}
 }
 bool CanInstall(){if(downloadingUpdate||(child!=null&&!child.HasExited)||Listener()!=0)return false;using(var current=Process.GetCurrentProcess()){string target=Assembly.GetExecutingAssembly().Location;foreach(var process in Process.GetProcessesByName(current.ProcessName)){using(process){if(process.Id==current.Id)continue;try{if(String.Equals(process.MainModule.FileName,target,StringComparison.OrdinalIgnoreCase))return false;}catch(System.ComponentModel.Win32Exception){return false;}catch(InvalidOperationException){}}}}return true;}
 void RefreshUpdateButton(){
  if(downloadUpdateButton==null)return;downloadUpdateButton.Text=preparedTag!=null?"Установить обновление":"Скачать обновление";
  downloadUpdateButton.Enabled=!checkingUpdate&&!downloadingUpdate&&updateIdle&&availableTag!=null;
  checkUpdateButton.Enabled=!checkingUpdate&&!downloadingUpdate;
 }
 void DownloadUpdate(){
  int run,attempt;if(!ParseBuild(availableTag,out run,out attempt)||!NewerBuild(BuildVersion,availableTag))return;
  if(!CanInstall()){MessageBox.Show(this,"Остановите игру, закройте редактор и другие окна этой версии перед обновлением.","Обновление");return;}
  if(preparedTag==availableTag&&preparedDir!=null){ConfirmInstall();return;}
  string tag=availableTag;
  if(MessageBox.Show(this,"Скачать версию "+tag+" с GitHub? Текущая программа останется без изменений. После проверки файла потребуется отдельное подтверждение установки.","1 из 2 · Скачать обновление",MessageBoxButtons.YesNo,MessageBoxIcon.Question)!=DialogResult.Yes)return;
  if(!CanInstall())return;
  DiscardPrepared();string target=Assembly.GetExecutingAssembly().Location;
  string dir=Path.Combine(Path.GetDirectoryName(target),".quiz-update-"+Guid.NewGuid().ToString("N"));
  Directory.CreateDirectory(dir);downloadingUpdate=true;RefreshUpdateButton();UpdateButtons(false,false);updateStatus.Text="Скачивание "+tag+"…";
  ThreadPool.QueueUserWorkItem(delegate{
   string error=null,hash=null;try{
    var drive=new DriveInfo(Path.GetPathRoot(dir));if(drive.AvailableFreeSpace<700L*1024*1024)throw new IOException("Нужно не менее 700 МБ свободного места в папке программы");
    string prefix=RepoUrl+"/releases/download/"+tag+"/",archive=Path.Combine(dir,"release.zip"),checksum=Path.Combine(dir,"release.sha256");
    DownloadAsset(prefix+ArchiveName+".sha256",checksum,4096,null);
    string expected=ParseChecksum(File.ReadAllText(checksum,Encoding.UTF8),ArchiveName);
    DownloadAsset(prefix+ArchiveName,archive,512L*1024*1024,delegate(long done,long total){
     try{BeginInvoke((Action)delegate{if(downloadingUpdate)updateStatus.Text="Скачивание "+tag+": "+(done/1048576)+" МБ"+(total>0?" / "+(total/1048576)+" МБ":"");});}catch(InvalidOperationException){}
    });
    if(FileSha256(archive)!=expected)throw new IOException("SHA-256 архива не совпадает. Установка отменена.");
    hash=ExtractVerifiedUpdate(archive,Path.Combine(dir,"new.exe"),tag);File.Delete(archive);File.Delete(checksum);
   }catch(Exception ex){error=ex.Message;try{Directory.Delete(dir,true);}catch{}}
   try{BeginInvoke((Action)delegate{
    downloadingUpdate=false;RefreshStatus();RefreshUpdateButton();
    if(error!=null){updateStatus.Text="Обновление не скачано: "+error;MessageBox.Show(this,error,"Ошибка скачивания",MessageBoxButtons.OK,MessageBoxIcon.Warning);return;}
    preparedDir=dir;preparedTag=tag;preparedHash=hash;updateStatus.Text="Версия "+tag+" скачана и проверена";RefreshUpdateButton();try{ConfirmInstall();}catch(Exception ex){updateStatus.Text="Не удалось начать установку";MessageBox.Show(this,ex.Message,"Обновление",MessageBoxButtons.OK,MessageBoxIcon.Warning);}
   });}catch(InvalidOperationException){try{Directory.Delete(dir,true);}catch{}}
  });
 }
 void ConfirmInstall(){
  if(preparedDir==null||preparedTag!=availableTag||!CanInstall())return;
  if(MessageBox.Show(this,"Версия "+preparedTag+" скачана и прошла проверку SHA-256. Установить сейчас? Программа автоматически закроется и запустится снова. Данные игры останутся на месте. Будет сохранена резервная копия старого EXE.","2 из 2 · Установить обновление",MessageBoxButtons.YesNo,MessageBoxIcon.Question)!=DialogResult.Yes){updateStatus.Text="Обновление готово. Установите позже.";return;}
  if(!CanInstall())throw new IOException("Сначала остановите игру и редактор");
  string target=Assembly.GetExecutingAssembly().Location,helper=Path.Combine(preparedDir,"updater.exe");
  using(var input=typeof(QuizApp).Assembly.GetManifestResourceStream("updater.exe"))using(var output=new FileStream(helper,FileMode.Create,FileAccess.Write,FileShare.None)){if(input==null)throw new IOException("Отсутствует модуль обновления");input.CopyTo(output);}
  using(var current=Process.GetCurrentProcess()){
   var args=new[]{current.Id.ToString(),current.StartTime.ToUniversalTime().Ticks.ToString(),target,preparedHash,port.ToString()};
   string command=String.Join(" ",Array.ConvertAll(args,QuoteArg));
   using(var process=Process.Start(new ProcessStartInfo(helper,command){UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=preparedDir})){if(process==null)throw new IOException("Не удалось запустить обновление");}
  }
  updateHandoff=true;Close();
 }
 static string QuoteArg(string value){return "\""+value.Replace("\"","\\\"")+"\"";}
 static void TestVerifiedArchive(){
  string dir=Path.Combine(Path.GetTempPath(),"quiz-archive-test-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(dir);
  try{
   string exe=Path.Combine(dir,"fixture.exe"),archive=Path.Combine(dir,"fixture.zip"),destination=Path.Combine(dir,"new.exe");File.WriteAllBytes(exe,new byte[]{77,90,1,2,3,4});string hash=FileSha256(exe);
   using(var zip=ZipFile.Open(archive,ZipArchiveMode.Create)){
    zip.CreateEntryFromFile(exe,"Local Party Quiz.exe");
    using(var writer=new StreamWriter(zip.CreateEntry("build-info.json").Open(),Encoding.UTF8))writer.Write(new JavaScriptSerializer().Serialize(new{releaseVersion="build-10-1",exeSha256=hash,exeBytes=6}));
    using(var writer=new StreamWriter(zip.CreateEntry("SHA256SUMS.txt").Open(),Encoding.UTF8))writer.Write(hash+"  Local Party Quiz.exe");
    using(var writer=new StreamWriter(zip.CreateEntry("../never-extracted.txt").Open()))writer.Write("not extracted");
   }
   if(ExtractVerifiedUpdate(archive,destination,"build-10-1")!=hash||FileSha256(destination)!=hash)throw new IOException("Verified extraction failed");
   bool rejected=false;try{ExtractVerifiedUpdate(archive,Path.Combine(dir,"wrong.exe"),"build-10-2");}catch(IOException){rejected=true;}if(!rejected)throw new IOException("Wrong archive version accepted");
   rejected=false;try{ParseChecksum(new string('a',64)+"  other.zip",ArchiveName);}catch(IOException){rejected=true;}if(!rejected)throw new IOException("Wrong checksum filename accepted");
  }finally{Directory.Delete(dir,true);}
 }
 static void TestUpdateMetadata(){
  if(!NewerBuild("build-9-1","build-10-1")||!NewerBuild("build-9-1","build-9-2")||NewerBuild("build-10-1","build-9-2")||NewerBuild("build-9-1","build-9-1")||NewerBuild("build-9-1","build-9-1/../evil")||!NewerBuild("local","build-10-1"))throw new Exception("Release version ordering failed");
  if(ParseChecksum(new string('a',64)+"  "+ArchiveName,ArchiveName)!=new string('a',64)||!TrustedDownloadUri(new Uri("https://release-assets.githubusercontent.com/test"))||TrustedDownloadUri(new Uri("https://github.com.evil.example/test"))||TrustedDownloadUri(new Uri("http://github.com/test")))throw new Exception("Update download validation failed");
  string json="{\"tag_name\":\"build-10-1\",\"draft\":false,\"prerelease\":false,\"assets\":[{\"name\":\"local-party-quiz-windows-x64.zip\",\"state\":\"uploaded\",\"size\":147000000},{\"name\":\"local-party-quiz-windows-x64.zip.sha256\",\"state\":\"uploaded\",\"size\":100}]}";
  if(PublishedTag(json)!="build-10-1"||PublishedTag(json.Replace("\"draft\":false","\"draft\":true"))!=null||PublishedTag(json.Replace("\"prerelease\":false","\"prerelease\":true"))!=null||PublishedTag(json.Replace("\"state\":\"uploaded\"","\"state\":\"new\""))!=null)throw new Exception("Release metadata validation failed");
 }
 static readonly string DotNetUrl="https://dotnet.microsoft.com/en-us/download/dotnet-framework/net48",VcUrl="https://aka.ms/vc14/vc_redist.x64.exe";
 void Downloads(){var f=new Form{Text="Официальные компоненты Microsoft",Width=580,Height=230,StartPosition=FormStartPosition.CenterParent};var panel=new FlowLayoutPanel{Dock=DockStyle.Fill,Padding=new Padding(20),FlowDirection=FlowDirection.TopDown};f.Controls.Add(panel);panel.Controls.Add(new Label{Text="Node и Python устанавливать не нужно: движок встроен.",AutoSize=true});foreach(var pair in new[]{new[]{".NET Framework 4.8 Runtime",DotNetUrl},new[]{"Visual C++ Runtime x64",VcUrl}}){string address=pair[1];var link=new LinkLabel{Text=pair[0],AutoSize=true,Margin=new Padding(5,15,5,5)};link.LinkClicked+=delegate{Process.Start(new ProcessStartInfo(address){UseShellExecute=true});};panel.Controls.Add(link);}f.ShowDialog(this);}
 string CheckPc(){
  var report=new StringBuilder();if(!Environment.Is64BitOperatingSystem)throw new Exception("Нужна 64-разрядная Windows.");report.AppendLine("OK: Windows x64, .NET "+Environment.Version);
  Directory.CreateDirectory(BaseDir);var probe=Path.Combine(BaseDir,"write-test-"+Guid.NewGuid().ToString("N"));try{File.WriteAllText(probe,"test");File.Delete(probe);}catch(Exception e){throw new Exception("Нет доступа к папке данных "+BaseDir+": "+e.Message);}report.AppendLine("OK: запись в папку данных");
  var drive=new DriveInfo(Path.GetPathRoot(BaseDir));if(!File.Exists(Path.Combine(Runtime,".complete"))&&drive.AvailableFreeSpace<500L*1024*1024)throw new Exception("Для распаковки нужно не менее 500 МБ свободного места.");report.AppendLine("OK: место для файлов");Extract();
  var psi=new ProcessStartInfo(Path.Combine(Runtime,"node.exe"),"--version"){UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true};
  try{using(var process=Process.Start(psi)){if(!process.WaitForExit(8000)){process.Kill();throw new Exception("Движок не отвечает");}if(process.ExitCode!=0)throw new Exception(process.StandardError.ReadToEnd());report.AppendLine("OK: встроенный Node "+process.StandardOutput.ReadToEnd().Trim());}}catch(Exception e){throw new Exception("Не запускается встроенный движок: "+e.Message+"\nПри ошибке DLL: "+VcUrl);}
  int listener=Listener();report.AppendLine(listener==0?"OK: порт "+port+" свободен":TrustedScript(listener)!=null?"OK: на порту найден наш сервер":"ВНИМАНИЕ: порт занят другой программой");
  report.AppendLine("Доступ с другого устройства проверяется на телефоне: изоляция Wi-Fi и брандмауэр могут ограничивать подключения.");File.WriteAllText(Path.Combine(BaseDir,"diagnostics.txt"),report.ToString());return report.ToString();
 }
 void StartServer(bool editMode=false){
 CheckPc();
 if(child!=null&&!child.HasExited){if(editorMode==editMode){RefreshStatus();return;}if(editMode)throw new Exception("Сначала остановите игру.");if(MessageBox.Show("Запустить последнюю подготовленную игру? Убедитесь, что черновик сохранён и игра подготовлена в редакторе.","Запуск игры",MessageBoxButtons.YesNo)!=DialogResult.Yes)return;StopServer();}
 int existing=Listener();
 if(existing!=0){
  if(editMode)throw new Exception("Сначала остановите работающий сервер.");
  string script=TrustedScript(existing);if(script==null)throw new Exception("Порт "+port+" занят другой программой. Она не будет остановлена.");
  child=Process.GetProcessById(existing);
  if(File.Exists(OwnerFile)){try{var record=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(File.ReadAllText(OwnerFile));if(Convert.ToInt32(record["pid"])==existing&&Convert.ToString(record["started"])==child.StartTime.ToUniversalTime().Ticks.ToString()){token=Convert.ToString(record["token"]);var info=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(Call("/api/info"));if(!info.ContainsKey("editorMode")||Convert.ToBoolean(info["editorMode"])||!String.Equals(script,Path.Combine(Runtime,"server.mjs"),StringComparison.OrdinalIgnoreCase))throw new Exception("Нужен новый экземпляр движка");editorMode=false;RefreshStatus();timer.Start();Log("Attached verified server "+existing);return;}}catch{}}
  Log("Migrating verified legacy server "+existing+" "+script);
  StopServer();
  string previous=Path.Combine(Path.GetDirectoryName(script),"data","local-party-quiz");var destination=Path.GetDirectoryName(OwnerFile);Directory.CreateDirectory(destination);
  foreach(string file in new[]{"state.json","config.json"}){var origin=Path.Combine(previous,file);var target=Path.Combine(destination,file);if(File.Exists(origin)&&!File.Exists(target))File.Copy(origin,target);}
 }
 var data=Path.GetDirectoryName(OwnerFile);Directory.CreateDirectory(data);
 var psi=new ProcessStartInfo(Path.Combine(Runtime,"node.exe"),"\""+Path.Combine(Runtime,"server.mjs")+"\""){WorkingDirectory=Runtime,UseShellExecute=false,CreateNoWindow=true};
 psi.EnvironmentVariables["PORT"]=port.ToString();psi.EnvironmentVariables["QUIZ_FILE"]=Path.Combine(Runtime,"quizzes","blank","quiz.json");psi.EnvironmentVariables["QUIZ_DATA_DIR"]=data;psi.EnvironmentVariables["QUIZ_LAUNCHER_TOKEN"]=token;psi.EnvironmentVariables["QUIZ_EDITOR_ONLY"]=editMode?"1":"0";editorMode=editMode;
 child=Process.Start(psi);File.WriteAllText(OwnerFile,new JavaScriptSerializer().Serialize(new {pid=child.Id,started=child.StartTime.ToUniversalTime().Ticks.ToString(),token=token,editorMode=editMode}));
 for(int i=0;i<100;i++){if(child.HasExited)throw new Exception("Сервер завершился при запуске. Подробности: "+Path.Combine(BaseDir,"launcher.log"));try{Call("/api/info");RefreshStatus();timer.Start();Log("Started server "+child.Id);return;}catch{Thread.Sleep(100);}}
 throw new Exception("Сервер не ответил после запуска.");
 }
 void StopServer(){
 timer.Stop();
 try{
  if(child==null){int pid=Listener();if(pid!=0){if(TrustedScript(pid)==null)throw new Exception("На порту работает другая программа. Остановка отменена.");child=Process.GetProcessById(pid);}}
  if(child!=null){if(!child.HasExited){child.Kill();if(!child.WaitForExit(5000))throw new Exception("Процесс сервера не завершился.");}child.Dispose();child=null;}
  if(Listener()!=0)throw new Exception("Порт всё ещё занят. Сервер не считается остановленным.");
  status.Text="Сервер остановлен. Игра недоступна, данные сохранены.";ClearStats();editorMode=false;addresses.Text="Откройте редактор или запустите игру.";UpdateButtons(false,false);Log("Stopped; port confirmed closed");
 }catch(Exception e){status.Text="Не удалось остановить: "+e.Message;Log(e.ToString());throw;}
 finally{if(Visible)timer.Start();}
 }
 static bool Flag(Dictionary<string,object> d,string key){return d!=null&&d.ContainsKey(key)&&Convert.ToBoolean(d[key]);}
 void ClearStats(){gameStatus.Text="Нет актуальных данных о сессии";progressLabel.Text="Прогресс недоступен";progress.Value=0;scores.Items.Clear();}
 void UpdateButtons(bool game,bool editing){updateIdle=!game&&!editing;RefreshUpdateButton();controlsByName["Сбросить сессию"].Enabled=!downloadingUpdate;foreach(var name in new[]{"Открыть телевизор","Пульт ведущего","Игроки","Заменить ведущего"})controlsByName[name].Enabled=game;controlsByName["Редактор игры"].Enabled=!game&&!downloadingUpdate;
  controlsByName["Запустить игру"].Enabled=!game&&!downloadingUpdate;controlsByName["Запустить игру"].Text="Запустить сервер";
  if(!game){modeSelect.Enabled=false;controlsByName["Начать автоигру"].Enabled=false;modeHelp.Text="После запуска сервера выберите режим игры.";}
  if(!game&&!editing){themeSelect.Enabled=false;snowChoice.Enabled=false;appearanceHint.Text="Для изменения запустите сервер или редактор.";}
 controlsByName["Остановить игру"].Enabled=game||editing;controlsByName["Остановить игру"].Text=editing?"Закрыть редактор":"Остановить";}
 void RefreshStatus(){
  var serializer=new JavaScriptSerializer();serializer.MaxJsonLength=12*1024*1024;bool gameReady=false;
  try{var obj=serializer.Deserialize<Dictionary<string,object>>(Call("/api/info"));bool editing=obj.ContainsKey("editorMode")&&Convert.ToBoolean(obj["editorMode"]);UpdateButtons(!editing,editing);if(editing){status.Text="Режим редактирования · игровой сервер выключен";addresses.Text="Редактор доступен только на этом компьютере.";tvPolicy.Text="Экран ТВ выключен во время редактирования.";ClearStats();var editStatus=serializer.Deserialize<Dictionary<string,object>>(Call("/api/launcher/status"));ShowAppearance(editStatus);return;}bool auto=Convert.ToString(obj["mode"])=="automatic";gameReady=Flag(obj,"gameReady");
   addresses.Text="Игроки: "+obj["joinUrl"]+"\nТелевизор: "+obj["tvUrl"]+(auto?"":"\nВедущий: "+obj["hostUrl"]);
   controlsByName["Пульт ведущего"].Enabled=!auto;controlsByName["Заменить ведущего"].Enabled=!auto;
   status.Text=gameReady?"Сервер работает · порт "+port:"Игра не подготовлена · остановите сервер и откройте редактор";}
  catch{bool busy=Listener()!=0;status.Text=!busy?"Сервер остановлен. Игра недоступна.":"Порт занят или сервер не отвечает. Проверьте журнал.";ClearStats();UpdateButtons(false,false);updateIdle=!busy;RefreshUpdateButton();controlsByName["Остановить игру"].Enabled=busy;addresses.Text="Откройте редактор или запустите игру.";tvPolicy.Text="ТВ не подключён.";return;}
  try{
   var d=serializer.Deserialize<Dictionary<string,object>>(Call("/api/launcher/status"));
   ShowAppearance(d);
   var people=(System.Collections.IList)d["players"];int online=0;foreach(Dictionary<string,object> p in people)if(Convert.ToBoolean(p["online"]))online++;
   var phase=Convert.ToString(d["phase"]);bool auto=Convert.ToString(d["mode"])=="automatic";
   updatingMode=true;try{modeSelect.SelectedIndex=auto?1:0;}finally{updatingMode=false;}
   modeSelect.Enabled=Flag(d,"canChangeMode");
   controlsByName["Начать автоигру"].Enabled=gameReady&&auto&&phase=="lobby"&&online>0;
   modeHelp.Text=auto?(phase=="lobby"?"Откройте телевизор, дождитесь игроков и нажмите «Начать автоигру».":"Автоигра: ответьте или пропустите; при тишине игра ждёт."):
    "Игра с ведущим: откройте телевизор и отсканируйте QR для пульта.";
   var names=new Dictionary<string,string>{{"rounds","Выбор раунда"},{"board","Выбор вопроса"},{"question","Приём ответов"},{"locked","Ответы закрыты"},{"reveal","Ответ раскрыт"},{"lobby","Ожидание запуска"},{"intermission","Результаты раунда"},{"finished","Игра завершена"}};
   var tv=d["tvStatus"] as Dictionary<string,object>;var display=d["display"] as Dictionary<string,object>;bool tvOnline=Convert.ToBoolean(d["tvConnected"]);string tvDetail=!tvOnline?"ТВ не подключён.":Flag(tv,"autoplayBlocked")&&Flag(display,"soundEnabled")?"ТВ подключён. Звук заблокирован браузером. Разрешите автовоспроизведение для адреса игры.":"ТВ подключён · звук "+(!Flag(display,"soundEnabled")?"выключен":Flag(tv,"soundReady")?"готов":"проверяется")+(Flag(tv,"fullscreenBlocked")?" · полный экран: средствами браузера":"");
   tvPolicy.Text=tvDetail;fullText.SetToolTip(tvPolicy,tvDetail);
   var q=d["question"] as Dictionary<string,object>;string detail=q==null?"":Convert.ToString(q["topic"])+" · "+q["price"]+" очков · ответили "+q["answered"]+"/"+(auto?q["expected"]:people.Count)+(phase=="question"&&q["seconds"]!=null?" · "+q["seconds"]+" сек.":"");
   gameStatus.Text=Convert.ToString(d["title"])+" · "+(Convert.ToBoolean(d["paused"])?"Пауза":names.ContainsKey(phase)?names[phase]:phase)+"\n"+(auto?"Без ведущего":"Ведущий: "+(Convert.ToBoolean(d["hostConnected"])?"на связи":"не подключён"))+"    ТВ: "+(Convert.ToBoolean(d["tvConnected"])?"на связи":"не подключён")+"\nУчастники: "+online+" на связи / "+people.Count+" зарегистрировано"+(d["round"]==null?"":" · "+d["round"])+"\n"+detail+(q==null?"":"\n"+Convert.ToString(q["prompt"]));
   int done=Convert.ToInt32(d["completedQuestions"]),total=Convert.ToInt32(d["totalQuestions"]);progress.Maximum=Math.Max(1,total);progress.Value=Math.Min(done,progress.Maximum);progressLabel.Text="Разыграно "+done+" / "+total+" вопросов · Раундов завершено "+d["finishedRounds"]+" / "+d["totalRounds"];
   scores.BeginUpdate();try{scores.Items.Clear();foreach(Dictionary<string,object> p in people){var item=new ListViewItem(Convert.ToString(p["name"]));item.SubItems.Add(Convert.ToString(p["score"]));item.SubItems.Add(Convert.ToBoolean(p["online"])?"На связи":"Нет связи");scores.Items.Add(item);}}finally{scores.EndUpdate();}
  }catch{ClearStats();}
 }
 void Open(string route){string address=baseUrl+route;if(route=="/editor"){if(child==null||child.HasExited)StartServer(true);if(!editorMode)throw new Exception("Сначала остановите игру.");Process.Start(new ProcessStartInfo(address){UseShellExecute=true});return;}try{var obj=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(Call("/api/info"));address=(string)obj[route=="/tv"?"tvUrl":route=="/host"?"hostUrl":"joinUrl"];}catch{}Process.Start(new ProcessStartInfo(address){UseShellExecute=true});}
 void SelectMode(string mode){Call("/api/launcher/mode",new JavaScriptSerializer().Serialize(new{mode=mode}));RefreshStatus();}
 void AutoStart(){Call("/api/launcher/auto/start","{}");RefreshStatus();}
 void TestAutoControl(){
  var testPrefs=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(Call("/api/launcher/appearance","{\"theme\":\"aurora\",\"snow\":true}"));
  RefreshStatus();
  if(!testPrefs.ContainsKey("appearance")||themeSelect.SelectedIndex!=3||!snowChoice.Checked)throw new IOException("PC appearance did not round-trip");
  themeSelect.SelectedIndex=0;snowChoice.Checked=false;
  SelectMode("automatic");
  var snap=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(Call("/api/launcher/status"));
  if(Convert.ToString(snap["mode"])!="automatic"||Convert.ToString(snap["phase"])!="lobby"||modeSelect.SelectedIndex!=1||controlsByName["Начать автоигру"].Enabled||controlsByName["Пульт ведущего"].Enabled)throw new IOException("Automatic lobby controls failed");
  bool refused=false;try{AutoStart();}catch(WebException e){using(var response=e.Response as HttpWebResponse){refused=response!=null&&(int)response.StatusCode==409;}}
  if(!refused)throw new IOException("Started an unprepared automatic session");
  SelectMode("hosted");
  if(modeSelect.SelectedIndex!=0||!controlsByName["Пульт ведущего"].Enabled)throw new IOException("Hosted controls were not restored");
 }
 void Admin(string action){bool temporary=false;if(child==null||child.HasExited){if(action!="reset")throw new Exception("Сначала запустите игру.");StartServer(true);temporary=true;}try{Call("/api/launcher/"+action,"{}");RefreshStatus();}finally{if(temporary)StopServer();}}
 [DllImport("user32.dll")]static extern bool SetProcessDPIAware();
 [STAThread]static int Main(string[] args){int p=8787;bool smoke=false;foreach(string a in args){if(a.StartsWith("--port="))int.TryParse(a.Substring(7),out p);if(a=="--smoke")smoke=true;}try{SetProcessDPIAware();}catch{}Application.EnableVisualStyles();foreach(string a in args)if(a.StartsWith("--layout-test=")){string outDir=a.Substring(14);try{return TestLayout(outDir);}catch(Exception e){Directory.CreateDirectory(outDir);File.WriteAllText(Path.Combine(outDir,"layout-report.txt"),"FAIL: "+e);return 1;}}var app=new QuizApp(p);if(!smoke){bool created;using(var mutex=new System.Threading.Mutex(true,"LocalPartyQuiz-"+p,out created)){if(!created){MessageBox.Show("Приложение квиза уже открыто. Используйте первое окно.","Квиз");return 0;}Application.Run(app);}return 0;}string result="";try{TestUpdateMetadata();TestVerifiedArchive();Extract();app.StartServer();bool ready=false;for(int i=0;i<100;i++){Thread.Sleep(100);try{app.Call("/api/info");ready=true;break;}catch{}}if(!ready)throw new Exception("Readiness timeout");app.Admin("reset");app.TestAutoControl();app.Admin("replace");string svg=app.Call("/api/qr.svg?text=http%3A%2F%2Flocalhost%2Fhost");if(!svg.Contains("<svg"))throw new Exception("QR failed");app.StopServer();if(app.Listener()!=0)throw new Exception("Stop left listener active");app.StartServer(true);if(!app.Call("/api/editor/draft").Contains("\"draft\""))throw new Exception("Editor draft unavailable");bool denied=false;try{app.Call("/api/state");}catch(WebException e){var response=e.Response as HttpWebResponse;denied=response!=null&&(int)response.StatusCode==409;}if(!denied)throw new Exception("Game API available in editor mode");app.StopServer();app.StartServer();denied=false;try{app.Call("/api/editor/draft");}catch(WebException e){var response=e.Response as HttpWebResponse;denied=response!=null&&(int)response.StatusCode==409;}if(!denied)throw new Exception("Editor API available in game mode");app.StopServer();if(app.Listener()!=0)throw new Exception("Restart/stop left listener active");result="PASS: update metadata, verified archive, embedded server, automatic lobby controls, reset/replace/QR, isolated editor and game modes, verified stop, restart and closed port.";return 0;}catch(Exception e){result="FAIL: "+e;return 1;}finally{try{app.StopServer();}catch(Exception e){result+=" Stop: "+e.Message;}File.WriteAllText(Path.Combine(Path.GetTempPath(),"LocalPartyQuiz-smoke.txt"),result);}}
}
