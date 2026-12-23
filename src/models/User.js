const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const movimientoSchema = new mongoose.Schema({
  from: { type: String, required: true },
  to: { type: String, required: true },
  piece: { type: String, default: 'p' },
  fen: { type: String, required: true },
  eval: { type: Number, default: 0.0 },
  quality: {
    type: String,
    default: 'Sólida'
  },
  explicacion: { type: String, default: '' },
  bestMove: { type: String, default: '' }
}, { _id: false });

const historialPartidaSchema = new mongoose.Schema({
  id: { type: String, required: true },
  fecha: { type: Date, default: Date.now },
  oponente: { type: String, required: true },
  resultado: { type: String, required: true }, // '1-0', '0-1', '1/2-1/2'
  precision: { type: Number, default: 85 },
  movimientos: [movimientoSchema]
}, { _id: false });

const userSchema = new mongoose.Schema({
  usuario: { type: String, required: true, unique: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  pais: { type: String, default: 'México' },
  elo: { type: Number, default: 1000 },
  avatar: { type: String, default: 'https://api.dicebear.com/7.x/bottts/png?seed=King' },
  partidasJugadas: { type: Number, default: 0 },
  partidasGanadas: { type: Number, default: 0 },
  partidasPerdidas: { type: Number, default: 0 },
  partidasEmpatadas: { type: Number, default: 0 },
  diaRetoActual: { type: Number, default: 1 },
  ultimaFechaRetoCompletado: { type: Date, default: null },
  retoCumplidoHoy: { type: Boolean, default: false },
  amigos: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  historialPartidas: [historialPartidaSchema],

  // ==========================================
  // RECUPERACIÓN DE CONTRASEÑA (OTP)
  // ==========================================
  resetPasswordCode: { type: String, default: null },
  resetPasswordExpires: { type: Date, default: null },

  // ==========================================
  // TIENDA, COSMÉTICOS Y PROGRESO DE BOTS
  // ==========================================
  monedas: { type: Number, default: 200 },
  botsVencidos: { type: [String], default: [] },

  // ==========================================
  // COFRE DE ANUNCIOS RECOMPENSADOS (5 DIARIOS)
  // ==========================================
  anunciosVistosHoy: { type: Number, default: 0 },
  fechaUltimoAnuncio: { type: String, default: '' }, // Formato YYYY-MM-DD (Hora México)

  // ==========================================
  // RETOS ADAPTATIVOS CON IA
  // ==========================================
  retoIA: {
    nivel: { type: Number, default: 1 },
    racha: { type: Number, default: 0 },
    completados: { type: Number, default: 0 },
    retoActual: {
      id: { type: String, default: null },
      titulo: { type: String, default: '' },
      descripcion: { type: String, default: '' },
      botDifficulty: { type: String, default: 'principiante' },
      tiempoSegundos: { type: Number, default: 600 },
      recompensaMonedas: { type: Number, default: 30 },
      colorJugador: { type: String, default: 'w' },
      completado: { type: Boolean, default: false }
    }
  },
  // ==========================================
  // COACH IA
  // ==========================================
  coachUsadosHoy: { type: Number, default: 0 },
  coachFechaUltimoUso: { type: String, default: '' },
  esPro: { type: Boolean, default: false },

  cosmeticosComprados: { 
    type: [String], 
    default: [
      'frame:acero',
      'pieceSet:madera',
      'trailVfx:ninguno',
      'trailVfx:humo',
      'captureVfx:cristal',
      'boardTheme:madera',
      'clockStyle:mecanico'
    ] 
  },
  cosmeticosEquipados: {
    frame: { type: String, default: 'acero' },
    pieceSet: { type: String, default: 'madera' },
    trailVfx: { type: String, default: 'humo' },
    captureVfx: { type: String, default: 'cristal' },
    boardTheme: { type: String, default: 'madera' },
    reactiveBoard: { type: Boolean, default: true },
    title: { type: String, default: '« El Estratega »' },
    banner: { type: String, default: 'banner-magma' },
    clockStyle: { type: String, default: 'mecanico' }
  }
}, { timestamps: true });

// Encriptar la contraseña antes de guardarla
userSchema.pre('save', async function() {
  if (!this.isModified('password')) return;
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
});

// Método para verificar la contraseña
userSchema.methods.compararPassword = async function(passwordIngresada) {
  return await bcrypt.compare(passwordIngresada, this.password);
};

module.exports = mongoose.model('User', userSchema);
