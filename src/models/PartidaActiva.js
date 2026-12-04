const mongoose = require('mongoose');

const PartidaActivaSchema = new mongoose.Schema({
  salaId: { type: String, required: true, unique: true },
  fen: { type: String, required: true },
  tiempoBlancas: { type: Number, default: 300 },
  tiempoNegras: { type: Number, default: 300 },
  turno: { type: String, default: 'w' },
  jugadores: [
    {
      id: String,
      userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      color: String,
      usuario: String
    }
  ],
  historialMovimientos: { type: Array, default: [] },
  partidaIniciada: { type: Boolean, default: false },
  gameOver: { type: Boolean, default: false },
  actualizadaEn: { type: Date, default: Date.now }
});

module.exports = mongoose.model('PartidaActiva', PartidaActivaSchema);