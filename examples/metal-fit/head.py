"""Optional updatable Core ML readout, using the same packed starting weights."""
from pathlib import Path
import sys
import numpy as np
from coremltools.models import datatypes, utils
from coremltools.models.neural_network import AdamParams, NeuralNetworkBuilder

weights = np.fromfile(sys.argv[1], np.uint8)
if weights.size != 8160:
    raise ValueError('Expected the 80-wide Tidal Glaze network')
head = (weights[-320:].reshape(80, 4)[:, 3].astype(np.float32) - 128) / 160
output = ('delta', datatypes.Array(1))
b = NeuralNetworkBuilder([('features', datatypes.Array(80))], [output])
b.add_inner_product('coating', head[None, :], None, 80, 1, False, 'features', 'delta')
b.make_updatable(['coating'])
b.set_mean_squared_error_loss('loss', output)
b.set_adam_optimizer(AdamParams(lr=0.002, batch=128))
b.set_epochs(12)
b.set_shuffle(42)
utils.convert_double_to_float_multiarray_type(b.spec)
utils.save_spec(b.spec, sys.argv[2])
