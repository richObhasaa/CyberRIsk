const B='C:/Users/geral/Documents/code/Projects/webdev/CyberRIsk/backend';
export default { root:B+'/../.superpowers/sdd/pg-harness',
 resolve:{alias:{supertest:B+'/node_modules/supertest','@backend':B}}, server:{fs:{strict:false}},
 test:{environment:'node',include:['*.test.ts'],testTimeout:7000000,hookTimeout:120000}};
