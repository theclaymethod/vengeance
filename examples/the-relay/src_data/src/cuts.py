"""Editorial negative / 24 fps. End frame is exclusive. Subsamples are true time samples."""
from dataclasses import dataclass
@dataclass(frozen=True)
class Take:
    id:str
    a:int
    b:int
    label:str
    n:int
    sub:int=2
    shutter:float=.46
    @property
    def length(self):return self.b-self.a
    def __str__(self):return f"{self.id}  {self.a/24:7.3f}–{self.b/24:7.3f}  {self.length:4d}   {self.label}"
takes={}
def cut(id,end,label,n=18,sub=2,shutter=.46):
    a=list(takes.values())[-1].b if takes else 0
    assert id not in takes and end>a and end%1==0
    takes[id]=Take(id,a,int(end),label,n,sub,shutter)
cut('A01',38,'Under the crown',84,14,.36)
cut('A02',83,'Between the arms',84,14,.397)
cut('A08',107,'Over the grid',84,14,.384)
cut('A03',151,'Load transfer',96,16,.41)
cut('A04',212,'A night later',96,16,.432)
cut('A09',248,'The last burn',96,16,.398)
cut('A05',302,'On the water',84,12,.418)
cut('A06',375,'Along the skin',84,14,.352)
cut('A07',432,'Temper colours',96,16,.167)
cut('B01',504,'Cold steel',36,6,.40)
cut('B02',624,'The terminator',18,3)
cut('B03',690,'Behind the bells',18,3)
cut('B04',816,'Hard dock',36,6)
cut('B05',866,'Separation',30,5)
cut('B06',912,'Sunstrike',18,3)
cut('C01',1104,'Another world',18,3)
cut('C02',1188,'Bank into shadow',18,3)
cut('C03',1272,'First light',24,4)
cut('C04',1344,'Bow wave',24,4,.34)
cut('C05',1428,'Wake',24,4,.35)
cut('C06',1488,'Through the fire',24,4,.33)
cut('D01',1566,'Retrograde',24,3)
cut('D02',1614,'Daylight',24,3)
cut('D03',1680,'There are two',24,3)
cut('D04',1726,'Contact patch',30,6,.341)
cut('D05',1776,'The last mile',24,6,.48)
cut('D06',1816,'Grazing light',24,6,.48)
cut('D07',1872,'Afterglow',24,6,.49)
cut('D08',1918,'Eyes ahead',80,16)
cut('D09',1984,'Two hundred and thirty-four metres',48,12)
cut('D10',2016,'Brake',24,6,.48)
cut('E01',2092,'One step',40,5)
cut('E02',2184,'0.38 g',48,6)
cut('E03',2304,'Two ships',40,5)
cut('E04',2400,'Through the glass',128,16,.494)
cut('E05',2454,'Someone at the door',32,4)
cut('END',2520,'Home',1,1)
if __name__=='__main__':
    for s in takes.values():print(s)
