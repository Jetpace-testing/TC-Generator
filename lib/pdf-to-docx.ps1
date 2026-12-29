# Converts a certificate PDF to an editable Word file with the Word installed on this PC.
# Usage: powershell -File pdf-to-docx.ps1 <input.pdf> <output.docx>
param([Parameter(Mandatory)] [string]$Pdf, [Parameter(Mandatory)] [string]$Docx)
$ErrorActionPreference = 'Stop'
$word = New-Object -ComObject Word.Application
try {
  $word.Visible = $false
  $word.DisplayAlerts = 0  # wdAlertsNone: no "Word will now convert your PDF" prompt
  # Open(FileName, ConfirmConversions, ReadOnly, AddToRecentFiles)
  $doc = $word.Documents.Open($Pdf, $false, $true, $false)
  try {
    $doc.SaveAs2($Docx, 16)  # wdFormatDocumentDefault (.docx)
  } finally {
    $doc.Close($false)
  }
} finally {
  $word.Quit()
  [void][Runtime.InteropServices.Marshal]::ReleaseComObject($word)
}
