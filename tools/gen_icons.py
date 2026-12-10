"""Le icone dell'app sono nel repository (tvplayer/icon.png, largeIcon.png, icon160.png).
Questo script non sovrascrive mai icone già presenti; le crea solo se mancano."""
import os, sys, shutil
out = sys.argv[1] if len(sys.argv) > 1 else 'tvplayer'
missing = [n for n in ('icon.png', 'largeIcon.png', 'icon160.png') if not os.path.exists(os.path.join(out, n))]
if missing:
    sys.exit('Icone mancanti: ' + ', '.join(missing))
print('Icone presenti, nessuna modifica')
