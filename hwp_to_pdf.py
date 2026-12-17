import os
import sys
import subprocess

def fix_com_registry():
    print("⚠️ COM 레지스트리 오류 감지. 자동 복구를 시도합니다...")
    
    paths = [
        r"C:\Program Files (x86)\Hnc\Office 2022\HOffice120\Bin\Hwp.exe",
        r"C:\Program Files (x86)\Hnc\Office 2024 Viewer\HOffice130\Bin\HwpViewer.exe"
    ]
    hwp_path = None
    for p in paths:
        if os.path.exists(p):
            hwp_path = p
            break
            
    if hwp_path:
        print(f"🔧 HWP 경로 발견: {hwp_path}")
        print("🛡️ 관리자 권한으로 레지스트리를 복구합니다. (Windows 보안 확인창에서 '예'를 눌러주세요)")
        cmd = f'powershell -WindowStyle Hidden -Command "Start-Process \'{hwp_path}\' -ArgumentList \'-regserver\' -Verb RunAs -Wait"'
        subprocess.run(cmd, shell=True)
        
        # Clear win32com cache
        import shutil
        cache1 = os.path.expandvars(r"%LOCALAPPDATA%\Temp\gen_py")
        cache2 = os.path.expandvars(r"%LOCALAPPDATA%\Programs\Python\Python312\Lib\site-packages\win32com\gen_py")
        if os.path.exists(cache1):
            try: shutil.rmtree(cache1)
            except: pass
        if os.path.exists(cache2):
            try: shutil.rmtree(cache2)
            except: pass
        return True
    else:
        print("❌ Hwp.exe 경로를 찾을 수 없습니다.")
        return False

try:
    from pyhwpx import Hwp
except Exception as e:
    err_str = str(e)
    if "2147319779" in err_str or "등록되지 않았습니다" in err_str:
        if fix_com_registry():
            os.execv(sys.executable, ['python'] + sys.argv)
        else:
            sys.exit(1)
    else:
        print(f"⚠️ 모듈 로딩 중 오류 발생: {e}")
        sys.exit(1)
def hwp_to_pdf(hwp_path, force_1up=True):
    if not os.path.exists(hwp_path):
        print("❌ 파일이 존재하지 않습니다.")
        sys.exit(1)

    abs_hwp = os.path.abspath(hwp_path)
    output_path = os.path.splitext(abs_hwp)[0] + ".pdf"
    hwp = None
    try:
        # Use pyhwpx to convert to PDF
        hwp = Hwp()
        hwp.open(abs_hwp)

        if force_1up:
            # 1) 모아찍기(2쪽/4쪽) 인쇄 설정이 저장된 문서도 1쪽(PrintMethod=0)으로 강제 출력
            try:
                pset = hwp.HParameterSet.HPrint
                hwp.HAction.GetDefault("PrintToPDFEx", pset.HSet)
                try:
                    pset.PrinterName = "Hancom PDF"
                except Exception:
                    pass
                pset.PrintMethod = 0
                try:
                    pset.PrintRange = 0
                except Exception:
                    pass
                try:
                    pset.UsingPagenum = 0
                except Exception:
                    pass
                try:
                    pset.PrintToFile = 1
                except Exception:
                    pass
                pset.FileName = output_path
                hwp.HAction.Execute("PrintToPDFEx", pset.HSet)
            except Exception as ex:
                print("⚠️ PrintToPDFEx 1쪽 강제 변환 실패, 대체 저장 시도:", ex)

            # 2) FileSaveAsPdf 실행 전 Print 설정의 PrintMethod=0 초기화
            if not (os.path.exists(output_path) and os.path.getsize(output_path) > 0):
                try:
                    print_act = hwp.CreateAction("Print")
                    print_set = print_act.CreateSet()
                    print_act.GetDefault(print_set)
                    print_set.SetItem("PrintMethod", 0)
                except Exception:
                    pass
                try:
                    pdf_act = hwp.CreateAction("FileSaveAsPdf")
                    pdf_set = pdf_act.CreateSet()
                    pdf_act.GetDefault(pdf_set)
                    pdf_set.SetItem("Format", "PDF")
                    pdf_set.SetItem("filename", output_path)
                    try:
                        pdf_set.SetItem("PrintMethod", 0)
                    except Exception:
                        pass
                    pdf_act.Execute(pdf_set)
                except Exception:
                    pass

        if not (os.path.exists(output_path) and os.path.getsize(output_path) > 0):
            hwp.save_as(output_path)

        print(f"✅ PDF 저장 완료: {output_path}")
        sys.exit(0)

    except Exception as e:
        print("⚠️ 변환 중 오류 발생:", e)
        sys.exit(1)
    finally:
        if hwp is not None:
            try:
                hwp.quit()
            except Exception:
                pass


if __name__ == "__main__":
    args = sys.argv[1:]
    force_1up = True
    file_args = []
    for arg in args:
        if arg == "--keep-nup":
            force_1up = False
        elif arg == "--force-1up":
            force_1up = True
        else:
            file_args.append(arg)

    if file_args:
        hwp_to_pdf(file_args[0], force_1up=force_1up)
    else:
        print("ℹ️ 변환할 .hwp 또는 .hwpx 파일을 전달해주세요.")
        sys.exit(1)
