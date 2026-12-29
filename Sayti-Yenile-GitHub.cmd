@echo off
cd /d "c:\Users\bagir\OneDrive\Desktop\BCG"
echo === 1) Kompyuterdeki deyisiklikler yadda saxlanir ===
git add -A
git commit -m "Son deqiq duzelisler ve ikonlar tetbiq edildi"
echo === 2) GitHub-dan son hal cekilir (Claude-un telefondan etdiyi deyisiklikler) ===
git pull --no-rebase --no-edit origin main
if errorlevel 1 (
  echo.
  echo XETA: GitHub ile kompyuter arasinda ziddiyyet var. Sayt YENILENMEDI.
  echo Claude-a yazin: "Sayti-Yenile xeta verdi".
  pause
  exit /b 1
)
echo === 3) GitHub-a gonderilir ===
git push origin main
pause
