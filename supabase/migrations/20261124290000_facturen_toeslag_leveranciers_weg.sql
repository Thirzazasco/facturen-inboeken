-- De optionele tabel toeslag_leveranciers (vaste toeslagcode per leverancier) is vervallen:
-- toeslagen worden per factuur handmatig samengevoegd in Valideren. Tabel was leeg.
drop table if exists facturen.toeslag_leveranciers;
notify pgrst, 'reload schema';
